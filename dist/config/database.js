"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.connectDatabase = connectDatabase;
exports.getDatabase = getDatabase;
exports.getDatabaseStatus = getDatabaseStatus;
exports.disconnectDatabase = disconnectDatabase;
const mongodb_1 = require("mongodb");
const env_1 = require("./env");
let client = null;
let database = null;
async function connectDatabase() {
    if (!env_1.env.mongodbUri) {
        throw new Error("MONGODB_URI is not configured");
    }
    if (database) {
        return database;
    }
    client = new mongodb_1.MongoClient(env_1.env.mongodbUri);
    await client.connect();
    database = client.db(env_1.env.mongodbDbName);
    await database.command({ ping: 1 });
    return database;
}
function getDatabase() {
    return database;
}
async function getDatabaseStatus() {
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
            latencyMs: Number(elapsedNanoseconds / 1000000n)
        };
    }
    catch {
        return {
            connected: false,
            latencyMs: 0,
            errorCode: "DB_CONNECTION_FAILED"
        };
    }
}
async function disconnectDatabase() {
    if (client) {
        await client.close();
    }
    client = null;
    database = null;
}
