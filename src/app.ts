import cors from "cors";
import express from "express";
import { errorHandler } from "./middleware/errorHandler";
import { logger } from "./middleware/logger";
import { requestId } from "./middleware/requestId";
import { getDatabaseStatus } from "./config/database";
import { env } from "./config/env";
import { ingestionRoutes } from "./modules/ingestion/routes/ingestionRoutes";
import { retrievalRoutes } from "./modules/retrieval/routes/retrievalRoutes";

export const app = express();

app.disable("x-powered-by");
app.use(requestId);
app.use(logger);
app.use(cors());
app.use(express.json({ limit: env.jsonBodyLimit }));

app.get("/v1/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    app: "resume-rag-backend",
    version: "1.0.0",
    uptime: process.uptime()
  });
});

app.get("/v1/health/db", async (_req, res) => {
  const status = await getDatabaseStatus();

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

app.use("/v1", ingestionRoutes);
app.use("/v1", retrievalRoutes);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    requestId: res.locals.requestId,
    errorCode: "NOT_FOUND",
    message: "Not found"
  });
});

app.use(errorHandler);
