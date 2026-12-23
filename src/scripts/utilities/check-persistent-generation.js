import dotenv from 'dotenv';
import { MongoClient } from 'mongodb';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkPersistenceReadiness, getPersistenceConfig, PersistenceReadinessError } from '../../services/persistentGeneration/readiness.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
dotenv.config({ path: path.join(root, '.env') });

let client;
try {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--create-indexes' && !arg.startsWith('--expected-database='))) {
    throw new PersistenceReadinessError('Unsupported readiness-check argument');
  }
  const config = getPersistenceConfig(process.env);
  const expectedDatabases = args.filter(arg => arg.startsWith('--expected-database='));
  if (expectedDatabases.length !== 1 ||
      expectedDatabases[0].slice('--expected-database='.length) !== config.database) {
    throw new PersistenceReadinessError('Expected database must match DB_NAME');
  }
  client = new MongoClient(config.uri, { serverSelectionTimeoutMS: 10000 });
  const result = await checkPersistenceReadiness(client, config, {
    createIndexes: args.includes('--create-indexes')
  });
  console.log(`Persistence readiness passed: ${result.collections} collections; ${result.indexesCreated} indexes created.`);
} catch (error) {
  const safeMessage = error instanceof PersistenceReadinessError
    ? error.message
    : `MongoDB or runtime error (${typeof error.code === 'number' ? error.code : 'unknown'})`;
  console.error(`Persistence readiness failed: ${safeMessage}`);
  process.exitCode = 1;
} finally {
  if (client) await client.close();
}
