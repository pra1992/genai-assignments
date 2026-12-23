import { getJiraRagContext, getTextRagContext } from './contextRetrieval.js';
import { generateWithLangChain, GenerationError } from './langchainGeneration.js';

export class TestCaseGenerationService {
  constructor({ db, jiraContextService, config, env = process.env, modelOptions = {}, textContext = getTextRagContext }) {
    this.db = db;
    this.jiraContextService = jiraContextService;
    this.config = config;
    this.env = env;
    this.modelOptions = modelOptions;
    this.textContext = textContext;
  }

  async generate({ sourceType, mode, query, storyKey, countMode = 'auto', count, feedback = [], history = [], historyTruncated = false, observe }) {
    if (!['text', 'jira'].includes(sourceType) || !['rag', 'baseline'].includes(mode) ||
        !['auto', 'custom'].includes(countMode) ||
        (countMode === 'custom' && (!Number.isInteger(count) || count < 1 || count > 50)) ||
        !Array.isArray(feedback) || !Array.isArray(history) ||
        (sourceType === 'text' && (typeof query !== 'string' || !query.trim() || storyKey)) ||
        (sourceType === 'jira' && (typeof storyKey !== 'string' || !storyKey.trim() || query))) {
      throw new GenerationError('INVALID_INPUT', 'A valid source, mode and count are required');
    }

    let story = query;
    let sourceStory = null;
    let context = { references: [], relatedStories: [], summary: '', warnings: [], stages: {} };
    const modelOptions = {
      ...this.modelOptions,
      onAttempt: event => {
        this.modelOptions.onAttempt?.(event);
        observe?.(event);
      }
    };

    if (mode === 'rag' || sourceType === 'jira') {
      const startedAt = performance.now();
      try {
        if (sourceType === 'text') {
          context = await this.textContext({
            query, db: this.db, env: this.env, config: this.config, modelOptions
          });
        } else {
          const normalizedKey = storyKey.trim().toUpperCase();
          if (!this.jiraContextService) throw new GenerationError('INVALID_CONFIG', 'Jira context service is required');
          if (mode === 'rag') {
            const jira = await getJiraRagContext({
              storyKey: normalizedKey, countMode, count, contextService: this.jiraContextService
            });
            sourceStory = jira.sourceStory;
            context = { ...context, references: jira.references, warnings: jira.warnings };
          } else {
            if (!this.db) throw new GenerationError('INVALID_CONFIG', 'Database is required for Jira stories');
            const collection = this.env.USER_STORIES_COLLECTION_NAME || 'user_stories';
            const record = await this.db.collection(collection).findOne({ key: normalizedKey });
            if (!record) throw new GenerationError('NOT_FOUND', 'Ingested Jira story was not found');
            sourceStory = this.jiraContextService.toSourceStory(record);
          }
          storyKey = normalizedKey;
          story = JSON.stringify(sourceStory);
        }
        observe?.({ stage: 'retrieval', status: 'succeeded', durationMs: Math.round(performance.now() - startedAt) });
      } catch (error) {
        observe?.({ stage: 'retrieval', status: 'failed', durationMs: Math.round(performance.now() - startedAt) });
        throw error;
      }
    }

    const result = await generateWithLangChain({
      ...modelOptions,
      story, storyKey: storyKey || '', sourceType, mode, countMode, count,
      references: context.references, relatedStories: context.relatedStories,
      contextSummary: context.summary, feedback, history, historyTruncated,
      config: this.config, env: this.env
    });
    return {
      ...result,
      sourceStory,
      context: {
        available: context.references.length > 0,
        referenceCount: context.references.length,
        referenceTestCases: context.references,
        relatedStories: context.relatedStories,
        summary: context.summary,
        warnings: context.warnings,
        retrieval: context.retrieval || null,
        stages: context.stages
      },
      timestamp: new Date().toISOString()
    };
  }
}
