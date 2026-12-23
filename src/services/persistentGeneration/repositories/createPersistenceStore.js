import { MongoClient } from 'mongodb';
import { PersistenceError, PersistenceRepository } from './PersistenceRepository.js';
import { checkPersistenceReadiness } from '../readiness.js';

export async function createPersistenceStore(config) {
  if (!config.enabled) {
    throw new PersistenceError('DISABLED', 'Persistent generation is disabled');
  }
  const client = new MongoClient(config.uri, { serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    return {
      repository: new PersistenceRepository(client, config),
      db: client.db(config.database),
      readiness: () => checkPersistenceReadiness(client, config),
      close: () => client.close()
    };
  } catch (error) {
    await client.close();
    throw error;
  }
}
