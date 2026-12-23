import test from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage } from '@langchain/core/messages';
import { RunnableLambda } from '@langchain/core/runnables';
import { getGenerationConfig } from '../../src/services/persistentGeneration/langchainGeneration.js';
import { TestCaseGenerationService } from '../../src/services/persistentGeneration/TestCaseGenerationService.js';

const config = getGenerationConfig({});
const sampleCase = {
  testCaseTitle: 'Submit a form', module: 'Forms', testCaseDescription: 'Submit valid input',
  preconditions: 'Application is open', testSteps: ['Open form', 'Enter name', 'Check details', 'Submit', 'View result'],
  expectedResults: 'Submission succeeds', priority: 'P2', testType: 'Functional', sourceCitations: []
};
const modelOptions = {
  modelFactory: () => RunnableLambda.from(() => new AIMessage(JSON.stringify({ newTestCases: [sampleCase] })))
};

test('baseline generation does not call retrieval', async () => {
  const service = new TestCaseGenerationService({
    config, modelOptions,
    textContext: async () => { throw new Error('retrieval must not run'); }
  });
  const result = await service.generate({
    sourceType: 'text', mode: 'baseline', query: 'A form accepts a name', countMode: 'custom', count: 1
  });
  assert.equal(result.generation.mode, 'baseline');
  assert.equal(result.context.referenceCount, 0);
});

test('text RAG generation passes retrieved context to the LangChain prompt', async () => {
  let promptText;
  const service = new TestCaseGenerationService({
    config,
    modelOptions: {
      modelFactory: () => RunnableLambda.from(value => {
        promptText = value.toChatMessages().at(-1).content;
        return new AIMessage(JSON.stringify({ newTestCases: [sampleCase] }));
      })
    },
    textContext: async () => ({
      references: [{ id: 'ref-1', title: 'Related case' }], relatedStories: [],
      summary: 'Synthetic context summary', warnings: [], stages: {}
    })
  });
  const result = await service.generate({
    sourceType: 'text', mode: 'rag', query: 'A form accepts a name', countMode: 'custom', count: 1
  });
  assert.match(promptText, /Synthetic context summary/);
  assert.equal(result.context.referenceCount, 1);
});

test('Jira RAG allows no matches with a warning and reports missing stories', async () => {
  const service = new TestCaseGenerationService({
    config, modelOptions,
    jiraContextService: {
      getGenerationContext: async () => ({
        sourceStory: { key: 'P-1', summary: 'Example' }, relatedTestCases: [], contextAvailable: false
      }),
      toSourceStory: story => story
    },
    db: { collection: () => ({ findOne: async () => null }) }
  });
  const result = await service.generate({ sourceType: 'jira', mode: 'rag', storyKey: 'p-1' });
  assert.deepEqual(result.context.warnings, ['NO_MATCHING_TEST_CASES']);
  await assert.rejects(service.generate({ sourceType: 'jira', mode: 'baseline', storyKey: 'p-1' }), { code: 'NOT_FOUND' });
});
