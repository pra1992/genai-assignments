import { MongoClient } from 'mongodb';
import { generateBatchEmbeddings } from '../../scripts/utilities/embeddingService.js';

export class JiraMongoIngestionService {
  constructor(jiraService) {
    this.jiraService = jiraService;
  }

  async ingestSession(sessionId) {
    const preview = await this.jiraService.fetchStories(sessionId);
    const stories = preview.userStories;
    if (stories.length === 0) {
      return {
        success: true,
        projectKey: preview.projectKey,
        total: 0,
        upserted: 0,
        modified: 0,
        failed: 0
      };
    }

    const mongoClient = new MongoClient(process.env.MONGODB_URI, {
      ssl: true,
      tlsAllowInvalidCertificates: true,
      tlsAllowInvalidHostnames: true,
      serverSelectionTimeoutMS: 30000
    });

    let upserted = 0;
    let modified = 0;
    let failed = 0;

    try {
      await mongoClient.connect();
      const db = mongoClient.db(process.env.DB_NAME);
      const collection = db.collection(
        process.env.USER_STORIES_COLLECTION_NAME || 'user_stories'
      );

      for (let index = 0; index < stories.length; index += 50) {
        const batch = stories.slice(index, index + 50);
        const inputs = batch.map((story) => this.createEmbeddingText(story));
        const embeddingResult = await generateBatchEmbeddings(inputs);
        const embeddings = embeddingResult?.embeddings || [];

        for (let storyIndex = 0; storyIndex < batch.length; storyIndex += 1) {
          const story = batch[storyIndex];
          if (!embeddings[storyIndex]) {
            failed += 1;
            continue;
          }

          const document = {
            ...story,
            embedding: embeddings[storyIndex],
            embeddingMetadata: {
              model: embeddingResult.model,
              createdAt: new Date(),
              source: 'jira'
            },
            ingestedAt: new Date()
          };

          const result = await collection.updateOne(
            { key: story.key },
            { $set: document },
            { upsert: true }
          );
          upserted += result.upsertedCount || 0;
          modified += result.modifiedCount || 0;
        }
      }

      return {
        success: failed === 0,
        projectKey: preview.projectKey,
        total: stories.length,
        upserted,
        modified,
        failed
      };
    } finally {
      await mongoClient.close();
    }
  }

  createEmbeddingText(story) {
    const components = Array.isArray(story.components) ? story.components.join(', ') : '';
    const labels = Array.isArray(story.labels) ? story.labels.join(', ') : '';
    const fixVersions = Array.isArray(story.fixVersions) ? story.fixVersions.join(', ') : '';

    return `
Story Key: ${story.key || ''}
Summary: ${story.summary || ''}
Description: ${story.description || ''}
Status: ${story.status?.name || ''}
Priority: ${story.priority?.name || ''}
Assignee: ${story.assignee?.displayName || ''}
Reporter: ${story.reporter?.displayName || ''}
Project: ${story.sourceProjectKey || ''}
Story Points: ${story.storyPoints ?? ''}
Components: ${components}
Labels: ${labels}
Fix Versions: ${fixVersions}
`.trim();
  }
}
