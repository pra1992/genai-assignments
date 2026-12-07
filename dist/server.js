"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const app_1 = require("./app");
const database_1 = require("./config/database");
const env_1 = require("./config/env");
async function start() {
    try {
        await (0, database_1.connectDatabase)();
        console.log(`Connected to MongoDB database: ${env_1.env.mongodbDbName}`);
        app_1.app.listen(env_1.env.port, () => {
            console.log(`Resume RAG backend listening on port ${env_1.env.port}`);
        });
    }
    catch (error) {
        const message = error instanceof Error ? error.message : "Unknown database error";
        console.error(`Failed to start server: ${message}`);
        process.exitCode = 1;
    }
}
async function shutdown() {
    await (0, database_1.disconnectDatabase)();
    process.exit(0);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
void start();
