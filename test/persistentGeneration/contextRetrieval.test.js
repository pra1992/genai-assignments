import test from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage } from '@langchain/core/messages';
import { RunnableLambda } from '@langchain/core/runnables';
import { getTextRagContext, getJiraRagContext } from '../../src/services/persistentGeneration/contextRetrieval.js';
import { getGenerationConfig } from '../../src/services/persistentGeneration/langchainGeneration.js';

const config = getGenerationConfig({});
const env = {
  COLLECTION_NAME: 'cases', VECTOR_INDEX_NAME: 'vector',
  BM25_INDEX_NAME: 'bm25', USER_STORIES_COLLECTION_NAME: 'stories',
  USER_STORIES_VECTOR_INDEX_NAME: 'story-vector', USER_STORIES_BM25_INDEX_NAME: 'story-bm25'
};
const fixtures = [
  { id: 'A', title: 'Submit a valid form', description: 'Valid input', steps: 'Submit', bm25Score: 9, vectorScore: 0.2 },
  { id: 'B', title: 'Reject an empty form', description: 'Missing input', steps: 'Reject', vectorScore: 0.95 }
];

function fakeDb({ empty = false, bm25Unavailable = false, storyUnavailable = false, cases = fixtures } = {}) {
  const stages = [];
  return {
    stages,
    collection: name => ({
      aggregate: pipeline => ({
        toArray: async () => {
          stages.push({ name, pipeline });
          if (name === 'stories' && storyUnavailable) throw new Error('story search unavailable');
          if (pipeline[0].$search && bm25Unavailable) throw new Error('BM25 unavailable');
          if (name === 'stories') return [{ key: 'STORY-1', summary: 'A story', vectorScore: 0.8, bm25Score: 3 }];
          if (empty) return [];
          return pipeline[0].$search ? [cases[0]] : cases;
        }
      })
    })
  };
}

function modelFactory(profile, options) {
  return RunnableLambda.from(value => {
    const messages = value.toChatMessages();
    if (messages[0].content.includes('Score the relevance')) {
      const { candidates } = JSON.parse(messages[1].content);
      return new AIMessage(JSON.stringify({
        rankings: candidates.map((candidate, index) => ({ index, score: candidate.id === 'B' ? 100 : 50 }))
      }));
    }
    return new AIMessage('Summary of the synthetic reference cases.');
  });
}

test('retrieves and combines RAG context before reranking and summarizing', async () => {
  const db = fakeDb();
  const result = await getTextRagContext({
    query: 'A user submits a form', db, env, config, modelOptions: { modelFactory },
    embed: async () => ({ embedding: [0.1, 0.2] }),
    preprocess: () => ({})
  });
  assert.deepEqual(result.references.map(item => item.id), ['B', 'A']);
  assert.equal(result.relatedStories[0].key, 'STORY-1');
  assert.match(result.summary, /synthetic reference cases/);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.stages.rerank.attempts[0].provider, 'groq');
  assert.equal(result.stages.summary.provider, 'groq');
  const weighted = db.stages.find(stage => stage.name === 'cases' && stage.pipeline[0].$search?.compound);
  assert.equal(weighted.pipeline[0].$search.compound.should[0].text.score.boost.value, 10);
  assert.equal(db.stages.filter(stage => stage.name === 'cases' && stage.pipeline[0].$vectorSearch).length, 2);
});

test('preserves legacy hybrid ordering for rounded BM25-only scores', async () => {
  const db = {
    collection: () => ({
      aggregate: pipeline => ({
        toArray: async () => {
          if (pipeline[0].$search?.compound) {
            return [{ id: 'A', bm25Score: 1 }, { id: 'B', bm25Score: 0.12363 }];
          }
          if (pipeline[0].$vectorSearch) return [{ id: 'C', vectorScore: 0.08242 }];
          throw new Error('Reranking unavailable');
        }
      })
    })
  };
  const result = await getTextRagContext({
    query: 'A form', db, env: { ...env, USER_STORIES_COLLECTION_NAME: '' }, config,
    modelOptions: { modelFactory }, embed: async () => ({ embedding: [0.1] }), preprocess: () => ({})
  });
  assert.deepEqual(result.retrieval.initialCandidateIds, ['A', 'B', 'C']);
});

test('deduplicates equivalent cases after reranking and preserves distinct cases', async () => {
  const cases = Array.from({ length: 6 }, (_, index) => ({
    id: `C-${index}`, title: index < 2 ? 'Identical title' : `Scenario number ${index}`,
    description: `Scenario ${index}`, steps: 'Submit', bm25Score: 5, vectorScore: 0.9
  }));
  const result = await getTextRagContext({
    query: 'A form', db: fakeDb({ cases }), env, config, modelOptions: { modelFactory },
    embed: async () => ({ embedding: [0.1] }), preprocess: () => ({})
  });
  assert.equal(result.references.length, 5);
  assert.equal(result.references.filter(item => item.title === 'Identical title').length, 1);
});

test('reports optional retrieval failures while preserving vector results', async () => {
  const result = await getTextRagContext({
    query: 'A form', db: fakeDb({ bm25Unavailable: true, storyUnavailable: true }),
    env, config, modelOptions: { modelFactory },
    embed: async () => ({ embedding: [0.1] }), preprocess: () => ({})
  });
  assert.ok(result.references.length > 0);
  assert.ok(result.warnings.includes('TEST_CASE_BM25_UNAVAILABLE'));
  assert.ok(result.warnings.includes('RELATED_STORIES_UNAVAILABLE'));
  assert.ok(result.warnings.includes('RERANK_UNAVAILABLE_USING_HYBRID'));
});

test('fails explicitly when mandatory vector retrieval has no results', async () => {
  await assert.rejects(getTextRagContext({
    query: 'A form', db: fakeDb({ empty: true }), env, config, modelOptions: { modelFactory },
    embed: async () => ({ embedding: [0.1] }), preprocess: () => ({})
  }), { code: 'NO_RAG_CONTEXT' });
});

test('does not present a failed context summary as successful', async () => {
  const failingSummary = () => RunnableLambda.from(value => {
    if (value.toChatMessages()[0].content.includes('Score the relevance')) return new AIMessage('invalid');
    const error = new Error('provider unavailable');
    error.status = 503;
    throw error;
  });
  await assert.rejects(getTextRagContext({
    query: 'A form', db: fakeDb(), env, config,
    modelOptions: { modelFactory: failingSummary, sleep: async () => {} },
    embed: async () => ({ embedding: [0.1] }), preprocess: () => ({})
  }), { code: 'PROVIDER_UNAVAILABLE' });
});

test('reuses Jira context and distinguishes an empty successful retrieval', async () => {
  const result = await getJiraRagContext({
    storyKey: 'P-1', countMode: 'custom', count: 2,
    contextService: {
      getGenerationContext: async (key, options) => {
        assert.equal(key, 'P-1');
        assert.equal(options.count, 2);
        return { sourceStory: { key }, relatedTestCases: [], contextAvailable: false };
      }
    }
  });
  assert.deepEqual(result.warnings, ['NO_MATCHING_TEST_CASES']);
  await assert.rejects(getJiraRagContext({
    storyKey: 'P-1',
    contextService: { getGenerationContext: async () => { throw new Error('database offline'); } }
  }), /database offline/);
});
