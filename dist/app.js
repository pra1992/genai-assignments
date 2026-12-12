"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.app = void 0;
const cors_1 = __importDefault(require("cors"));
const express_1 = __importDefault(require("express"));
const errorHandler_1 = require("./middleware/errorHandler");
const logger_1 = require("./middleware/logger");
const requestId_1 = require("./middleware/requestId");
const database_1 = require("./config/database");
const env_1 = require("./config/env");
const ingestionRoutes_1 = require("./modules/ingestion/routes/ingestionRoutes");
const retrievalRoutes_1 = require("./modules/retrieval/routes/retrievalRoutes");
exports.app = (0, express_1.default)();
exports.app.disable("x-powered-by");
exports.app.use(requestId_1.requestId);
exports.app.use(logger_1.logger);
exports.app.use((0, cors_1.default)());
exports.app.use(express_1.default.json({ limit: env_1.env.jsonBodyLimit }));
exports.app.get("/v1/health", (_req, res) => {
    res.status(200).json({
        status: "ok",
        app: "resume-rag-backend",
        version: "1.0.0",
        uptime: process.uptime()
    });
});
exports.app.get("/v1/health/db", async (_req, res) => {
    const status = await (0, database_1.getDatabaseStatus)();
    if (!status.connected) {
        res.status(503).json({
            status: "error",
            database: "mongodb",
            connected: false,
            errorCode: status.errorCode,
            requestId: res.locals.requestId
        });
        return;
    }
    res.status(200).json({
        status: "ok",
        database: "mongodb",
        connected: true,
        latencyMs: status.latencyMs
    });
});
exports.app.use("/v1", ingestionRoutes_1.ingestionRoutes);
exports.app.use("/v1", retrievalRoutes_1.retrievalRoutes);
exports.app.use((_req, res) => {
    res.status(404).json({
        success: false,
        requestId: res.locals.requestId,
        errorCode: "NOT_FOUND",
        message: "Not found"
    });
});
exports.app.use(errorHandler_1.errorHandler);
