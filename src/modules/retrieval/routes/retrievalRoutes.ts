import { Router } from "express";
import { retrievalController } from "../controllers/retrievalController";

export const retrievalRoutes = Router();

retrievalRoutes.get("/candidate/:id", retrievalController.candidateProfile);
retrievalRoutes.get("/search/readiness", retrievalController.readiness);
retrievalRoutes.post("/embeddings", retrievalController.embedQuery);
retrievalRoutes.post("/search/bm25", retrievalController.bm25);
retrievalRoutes.post("/search/vector", retrievalController.vector);
retrievalRoutes.post("/search/hybrid", retrievalController.hybrid);
retrievalRoutes.post("/search/candidates", retrievalController.candidates);
retrievalRoutes.post("/search/rerank", retrievalController.rerank);
retrievalRoutes.post("/search/summarize", retrievalController.summarize);
retrievalRoutes.post("/search", retrievalController.search);
