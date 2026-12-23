import test from 'node:test';
import assert from 'node:assert/strict';
import { getPersistenceConfig, checkPersistenceReadiness } from '../../src/services/persistentGeneration/readiness.js';

const env = {
  MONGODB_URI: 'mongodb://localhost/test',
  DB_NAME: 'test',
  RAG_PERSISTENCE_ENABLED: 'false',
  RAG_CONVERSATIONS_COLLECTION: 'conversations',
  RAG_MEMORY_COLLECTION: 'memory',
  RAG_EXECUTIONS_COLLECTION: 'executions',
  RAG_FEEDBACK_COLLECTION: 'feedback'
};

function fakeClient({ missing = '', conflict = false, writeFails = false } = {}) {
  const created = [];
  let aborted = false;
  const collection = name => ({
    listIndexes: () => ({
      toArray: async () => conflict && name === 'conversations'
        ? [{ name: 'conversationId_1', key: { conversationId: 1 }, unique: false }]
        : [{ name: '_id_', key: { _id: 1 } }]
    }),
    insertOne: async () => {
      if (writeFails) throw new Error('transaction write failed');
    },
    createIndex: async (keys, options) => created.push({ name, keys, options })
  });
  return {
    created,
    wasAborted: () => aborted,
    connect: async () => {},
    db: () => ({
      listCollections: ({ name }) => ({ hasNext: async () => name !== missing }),
      collection
    }),
    startSession: () => ({
      startTransaction: () => {},
      abortTransaction: async () => { aborted = true; },
      endSession: async () => {}
    })
  };
}

test('requires distinct configured collections and a valid feature flag', () => {
  assert.equal(getPersistenceConfig(env).enabled, false);
  assert.throws(() => getPersistenceConfig({ ...env, RAG_MEMORY_COLLECTION: '' }), /RAG_MEMORY_COLLECTION/);
  assert.throws(() => getPersistenceConfig({ ...env, RAG_MEMORY_COLLECTION: 'conversations' }), /distinct/);
  assert.throws(() => getPersistenceConfig({ ...env, RAG_MEMORY_COLLECTION: 'test_cases' }), /distinct/);
  assert.throws(() => getPersistenceConfig({ ...env, RAG_PERSISTENCE_ENABLED: 'yes' }), /true or false/);
});

test('checks transactions and creates indexes only when requested', async () => {
  const client = fakeClient();
  const result = await checkPersistenceReadiness(client, getPersistenceConfig(env), { createIndexes: true });
  assert.equal(result.indexesCreated, 9);
  assert.equal(client.created.length, 9);
  assert.equal(client.wasAborted(), true);

  const checkOnly = fakeClient();
  await assert.rejects(checkPersistenceReadiness(checkOnly, getPersistenceConfig(env)), /indexes are missing/);
  assert.equal(checkOnly.created.length, 0);
});

test('does not create indexes when a collection is missing or an index conflicts', async () => {
  for (const options of [{ missing: 'memory' }, { conflict: true }]) {
    const client = fakeClient(options);
    await assert.rejects(checkPersistenceReadiness(client, getPersistenceConfig(env), { createIndexes: true }));
    assert.equal(client.created.length, 0);
  }
});

test('reports inaccessible MongoDB and failed transaction writes without creating indexes', async () => {
  const unavailable = fakeClient();
  unavailable.connect = async () => { throw new Error('connection failed'); };
  await assert.rejects(checkPersistenceReadiness(unavailable, getPersistenceConfig(env)), /connection failed/);

  const noWriteAccess = fakeClient({ writeFails: true });
  await assert.rejects(
    checkPersistenceReadiness(noWriteAccess, getPersistenceConfig(env), { createIndexes: true }),
    /transaction write failed/
  );
  assert.equal(noWriteAccess.created.length, 0);
});
