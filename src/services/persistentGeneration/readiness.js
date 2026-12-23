import { randomUUID } from 'node:crypto';

const collectionSettings = [
  'RAG_CONVERSATIONS_COLLECTION',
  'RAG_MEMORY_COLLECTION',
  'RAG_EXECUTIONS_COLLECTION',
  'RAG_FEEDBACK_COLLECTION'
];

const indexes = [
  ['RAG_CONVERSATIONS_COLLECTION', { conversationId: 1 }, true],
  ['RAG_CONVERSATIONS_COLLECTION', { ownerId: 1, updatedAt: -1 }, false],
  ['RAG_MEMORY_COLLECTION', { memoryRecordId: 1 }, true],
  ['RAG_MEMORY_COLLECTION', { conversationId: 1, sequence: 1 }, true],
  ['RAG_EXECUTIONS_COLLECTION', { executionId: 1 }, true],
  ['RAG_EXECUTIONS_COLLECTION', { ownerId: 1, conversationId: 1, idempotencyKey: 1 }, true],
  ['RAG_EXECUTIONS_COLLECTION', { conversationId: 1, createdAt: -1 }, false],
  ['RAG_FEEDBACK_COLLECTION', { feedbackId: 1 }, true],
  ['RAG_FEEDBACK_COLLECTION', { executionId: 1, caseRecordId: 1, createdAt: 1 }, false]
];

export class PersistenceReadinessError extends Error {}

export function getPersistenceConfig(env) {
  const uri = env.MONGODB_URI?.trim();
  const database = env.DB_NAME?.trim();
  if (!uri || !database) throw new PersistenceReadinessError('MONGODB_URI and DB_NAME must be configured');
  if (!['true', 'false'].includes(env.RAG_PERSISTENCE_ENABLED)) {
    throw new PersistenceReadinessError('RAG_PERSISTENCE_ENABLED must be true or false');
  }

  const collections = {};
  for (const setting of collectionSettings) {
    const name = env[setting]?.trim();
    if (!name || name.includes('\0') || name.startsWith('system.') || name.includes('$')) {
      throw new PersistenceReadinessError(`${setting} must contain a valid MongoDB collection name`);
    }
    collections[setting] = name;
  }

  const names = Object.values(collections);
  const existingCollections = [
    env.COLLECTION_NAME?.trim() || 'test_cases',
    env.USER_STORIES_COLLECTION_NAME?.trim() || 'user_stories'
  ];
  if (new Set(names).size !== names.length || names.some(name => existingCollections.includes(name))) {
    throw new PersistenceReadinessError('Persistent-generation collections must be distinct from each other and existing collections');
  }

  return { uri, database, collections, enabled: env.RAG_PERSISTENCE_ENABLED === 'true' };
}

function indexName(keys) {
  return Object.entries(keys).map(([field, direction]) => `${field}_${direction}`).join('_');
}

function sameKeys(left, right) {
  return JSON.stringify(Object.entries(left)) === JSON.stringify(Object.entries(right));
}

export async function checkPersistenceReadiness(client, config, { createIndexes = false } = {}) {
  await client.connect();
  const db = client.db(config.database);
  const collections = new Map();
  const missingIndexes = [];

  for (const setting of collectionSettings) {
    const name = config.collections[setting];
    if (!await db.listCollections({ name }, { nameOnly: true }).hasNext()) {
      throw new PersistenceReadinessError(`Collection ${setting} does not exist`);
    }
    const collection = db.collection(name);
    collections.set(setting, {
      collection,
      existingIndexes: await collection.listIndexes().toArray()
    });
  }

  for (const [setting, keys, unique] of indexes) {
    const { collection, existingIndexes } = collections.get(setting);
    const name = indexName(keys);
    const existing = existingIndexes.find(index => sameKeys(index.key, keys) || index.name === name);
    if (existing) {
      if (!sameKeys(existing.key, keys) || Boolean(existing.unique) !== unique ||
          existing.partialFilterExpression || existing.sparse || existing.collation ||
          existing.expireAfterSeconds !== undefined) {
        throw new PersistenceReadinessError(`Conflicting index ${name} in ${setting}; resolve it before proceeding`);
      }
    } else {
      missingIndexes.push({ setting, collection, keys, unique, name });
    }
  }

  const session = client.startSession();
  try {
    session.startTransaction();
    await collections.get('RAG_CONVERSATIONS_COLLECTION').collection.insertOne(
      { _id: randomUUID(), readinessProbe: true },
      { session }
    );
    await session.abortTransaction();
  } finally {
    await session.endSession();
  }

  if (missingIndexes.length && !createIndexes) {
    throw new PersistenceReadinessError(`${missingIndexes.length} required indexes are missing`);
  }
  for (const index of missingIndexes) {
    await index.collection.createIndex(index.keys, { name: index.name, unique: index.unique });
  }

  return { collections: collectionSettings.length, indexesCreated: missingIndexes.length };
}
