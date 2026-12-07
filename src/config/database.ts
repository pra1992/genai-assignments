import { Db, MongoClient } from "mongodb";
import { env } from "./env";

let client: MongoClient | null = null;
let database: Db | null = null;

export async function connectDatabase(): Promise<Db> {
  if (!env.mongodbUri) {
    throw new Error("MONGODB_URI is not configured");
  }

  if (database) {
    return database;
  }

  client = new MongoClient(env.mongodbUri);
  await client.connect();
  database = client.db(env.mongodbDbName);
  await database.command({ ping: 1 });
  return database;
}

export function getDatabase(): Db | null {
  return database;
}

export async function getDatabaseStatus(): Promise<{
  connected: boolean;
  latencyMs: number;
  errorCode?: string;
}> {
  if (!database) {
    return {
      connected: false,
      latencyMs: 0,
      errorCode: "DB_CONNECTION_FAILED"
    };
  }

  const startedAt = process.hrtime.bigint();
  try {
    await database.command({ ping: 1 });
    const elapsedNanoseconds = process.hrtime.bigint() - startedAt;
    return {
      connected: true,
      latencyMs: Number(elapsedNanoseconds / 1_000_000n)
    };
  } catch {
    return {
      connected: false,
      latencyMs: 0,
      errorCode: "DB_CONNECTION_FAILED"
    };
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (client) {
    await client.close();
  }
  client = null;
  database = null;
}
