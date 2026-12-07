import { app } from "./app";
import { connectDatabase, disconnectDatabase } from "./config/database";
import { env } from "./config/env";

async function start(): Promise<void> {
  try {
    await connectDatabase();
    console.log(`Connected to MongoDB database: ${env.mongodbDbName}`);

    app.listen(env.port, () => {
      console.log(`Resume RAG backend listening on port ${env.port}`);
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown database error";
    console.error(`Failed to start server: ${message}`);
    process.exitCode = 1;
  }
}

async function shutdown(): Promise<void> {
  await disconnectDatabase();
  process.exit(0);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

void start();
