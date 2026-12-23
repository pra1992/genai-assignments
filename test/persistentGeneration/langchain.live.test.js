import test from 'node:test';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import { generateWithLangChain, getGenerationConfig } from '../../src/services/persistentGeneration/langchainGeneration.js';
import { getTextRagContext } from '../../src/services/persistentGeneration/contextRetrieval.js';
import { TestCaseGenerationService } from '../../src/services/persistentGeneration/TestCaseGenerationService.js';

dotenv.config();
const enabled = process.env.RAG_RUN_LIVE_PROVIDER_TESTS === 'true';
const config = getGenerationConfig(process.env);

for (const profile of [config.simple, config.complex]) {
  test(`LangChain synthetic generation through ${profile.provider}`, { skip: !enabled }, async () => {
    const result = await generateWithLangChain({
      story: 'A user submits a form containing a required name. A valid name is accepted.',
      sourceType: 'text',
      mode: 'baseline',
      countMode: 'custom',
      count: 1,
      config: { ...config, simple: profile, fallbackEnabled: false, maxOutputTokens: 1200 }
    });
    assert.equal(result.generation.provider, profile.provider);
    assert.equal(result.response.newTestCases.length, 1);
  });
}

test('LangChain synthetic RAG stages and generation', { skip: !enabled }, async () => {
  const document = {
    id: 'EXAMPLE-1', title: 'Validate a required name', description: 'A required name is submitted.',
    module: 'Forms', steps: 'Enter a name and submit.', expectedResults: 'Valid input is accepted.',
    bm25Score: 2, vectorScore: 0.9
  };
  const db = { collection: () => ({ aggregate: () => ({ toArray: async () => [document] }) }) };
  const testEnv = {
    ...process.env, COLLECTION_NAME: 'synthetic_cases', VECTOR_INDEX_NAME: 'synthetic_vector',
    BM25_INDEX_NAME: 'synthetic_bm25', USER_STORIES_COLLECTION_NAME: '', USER_STORIES_VECTOR_INDEX_NAME: ''
  };
  const testConfig = { ...config, fallbackEnabled: false, maxOutputTokens: 1200 };
  const service = new TestCaseGenerationService({
    db, config: testConfig, env: testEnv,
    textContext: options => getTextRagContext({
      ...options, embed: async () => ({ embedding: [0.1] }), preprocess: () => ({})
    })
  });
  const result = await service.generate({
    sourceType: 'text', mode: 'rag',
    query: 'A form accepts a valid name.', countMode: 'custom', count: 1
  });
  assert.equal(result.generation.provider, testConfig.simple.provider);
  assert.equal(result.context.referenceCount, 1);
  assert.equal(result.response.newTestCases.length, 1);
});
