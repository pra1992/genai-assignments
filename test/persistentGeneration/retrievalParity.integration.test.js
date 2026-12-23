import test from 'node:test';
import assert from 'node:assert/strict';
import dotenv from 'dotenv';
import { MongoClient } from 'mongodb';
import { AIMessage } from '@langchain/core/messages';
import { RunnableLambda } from '@langchain/core/runnables';
import { getTextRagContext } from '../../src/services/persistentGeneration/contextRetrieval.js';
import { getGenerationConfig } from '../../src/services/persistentGeneration/langchainGeneration.js';

dotenv.config();
const enabled = process.env.RAG_RUN_PARITY_TEST === 'true';

test('synthetic-query hybrid retrieval matches the legacy endpoint', { skip: !enabled }, async () => {
  assert.equal((process.env.EMBEDDING_PROVIDER || 'openai').toLowerCase(), 'openai',
    'Parity test is limited to the approved OpenAI embedding provider');
  assert.ok(!process.env.EMBEDDING_BASE_URL, 'Parity test requires the standard OpenAI embedding endpoint');
  const query = 'A user submits a valid form with a required name.';
  const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    const modelFactory = () => RunnableLambda.from(value => {
      const messages = value.toChatMessages();
      if (messages[0].content.includes('Score the relevance')) {
        const { candidates } = JSON.parse(messages[1].content);
        return new AIMessage(JSON.stringify({
          rankings: candidates.map((candidate, index) => ({ index, score: 100 - index }))
        }));
      }
      return new AIMessage('Synthetic local summary.');
    });
    const result = await getTextRagContext({
      query, db: client.db(process.env.DB_NAME), config: getGenerationConfig(process.env),
      env: { ...process.env, USER_STORIES_COLLECTION_NAME: '', USER_STORIES_VECTOR_INDEX_NAME: '' },
      modelOptions: { modelFactory }
    });
    const legacy = await fetch('http://127.0.0.1:3001/api/search/hybrid', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: result.processedQuery, limit: 50, bm25Weight: 0.4, vectorWeight: 0.6 })
    });
    assert.equal(legacy.status, 200, 'Legacy hybrid search did not succeed');
    const legacyResult = await legacy.json();
    assert.ok(legacyResult.results.length > 0, 'Legacy search did not return results for the synthetic query');
    const expected = legacyResult.results.map(item => String(item.id || item._id));
    const actual = result.retrieval.initialCandidateIds;
    assert.ok(JSON.stringify(expected) === JSON.stringify(actual),
      `Initial hybrid candidates differ: legacy=${expected.length}, persistent=${actual.length}, ` +
      `shared=${expected.filter(id => actual.includes(id)).length}, firstMismatch=${expected.findIndex((id, index) => id !== actual[index])}, ` +
      `legacyBm25=${legacyResult.stats.bm25Available}, persistentBm25=${!result.warnings.includes('TEST_CASE_BM25_UNAVAILABLE')}`);
  } finally {
    await client.close();
  }
});
