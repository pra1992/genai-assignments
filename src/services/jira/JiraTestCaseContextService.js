import { MongoClient } from 'mongodb';
import { generateEmbedding } from '../../scripts/utilities/embeddingService.js';

export class JiraTestCaseContextService {
  constructor({ mongoClientFactory = (uri, options) => new MongoClient(uri, options), embedText = generateEmbedding } = {}) {
    this.mongoClientFactory = mongoClientFactory;
    this.embedText = embedText;
  }

  async getGenerationContext(storyKey, options = {}) {
    const normalizedStoryKey = String(storyKey || '').trim().toUpperCase();
    if (!normalizedStoryKey) {
      const error = new Error('storyKey is required');
      error.statusCode = 400;
      throw error;
    }

    const countMode = options.countMode || 'auto';
    const requestedCount = Number(options.count);
    if (!['auto', 'custom'].includes(countMode)) {
      const error = new Error('countMode must be auto or custom');
      error.statusCode = 400;
      throw error;
    }
    if (countMode === 'custom' && (!Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 50)) {
      const error = new Error('count must be a whole number between 1 and 50');
      error.statusCode = 400;
      throw error;
    }

    const mongoUri = process.env.MONGODB_URI;
    const databaseName = process.env.DB_NAME;
    const storyCollectionName = process.env.USER_STORIES_COLLECTION_NAME || 'user_stories';
    const testCaseCollectionName = process.env.COLLECTION_NAME || 'test_cases';
    const vectorIndexName = process.env.VECTOR_INDEX_NAME;
    if (!mongoUri || !databaseName || !vectorIndexName) {
      const error = new Error('MongoDB URI, database, and test-case vector index must be configured');
      error.statusCode = 503;
      throw error;
    }

    const client = this.mongoClientFactory(mongoUri, {
      serverSelectionTimeoutMS: 30000,
      connectTimeoutMS: 30000,
      socketTimeoutMS: 30000
    });

    try {
      await client.connect();
      const db = client.db(databaseName);
      const userStories = db.collection(storyCollectionName);
      const story = await userStories.findOne({ key: normalizedStoryKey });
      if (!story) {
        const error = new Error(`Jira story ${normalizedStoryKey} was not found in the ingested user-stories collection`);
        error.statusCode = 404;
        throw error;
      }

      const storyQuery = this.createStoryQuery(story);
      const embeddingResult = await this.embedText(storyQuery);
      if (!embeddingResult?.embedding?.length) {
        throw new Error('Could not generate an embedding for the selected Jira story');
      }

      const testCases = await db.collection(testCaseCollectionName).aggregate([
        {
          $vectorSearch: {
            queryVector: embeddingResult.embedding,
            path: 'embedding',
            numCandidates: 100,
            limit: 5,
            index: vectorIndexName
          }
        },
        {
          $project: {
            _id: 0,
            id: 1,
            module: 1,
            title: 1,
            description: 1,
            steps: 1,
            expectedResults: 1,
            preRequisites: 1,
            priority: 1,
            automationManual: 1,
            type: 1,
            score: { $meta: 'vectorSearchScore' }
          }
        }
      ]).toArray();

      return {
        sourceStory: this.toSourceStory(story),
        generationOptions: {
          countMode,
          count: countMode === 'custom' ? requestedCount : null
        },
        contextAvailable: testCases.length > 0,
        relatedTestCases: testCases
      };
    } finally {
      await client.close();
    }
  }

  createStoryQuery(story) {
    const status = typeof story.status === 'object' ? story.status?.name : story.status;
    const priority = typeof story.priority === 'object' ? story.priority?.name : story.priority;
    return [
      `Story: ${story.key || ''}`,
      `Summary: ${story.summary || ''}`,
      `Description: ${story.description || ''}`,
      `Acceptance criteria: ${story.acceptanceCriteria || ''}`,
      `Status: ${status || ''}`,
      `Priority: ${priority || ''}`,
      `Components: ${(story.components || []).join(', ')}`,
      `Labels: ${(story.labels || []).join(', ')}`
    ].join('\n');
  }

  toSourceStory(story) {
    return {
      key: story.key,
      summary: story.summary || '',
      description: story.description || '',
      acceptanceCriteria: story.acceptanceCriteria || '',
      module: story.module || story.epic || story.components?.[0] || 'General',
      projectKey: story.sourceProjectKey || story.project || ''
    };
  }
}
