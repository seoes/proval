import { Hono } from "hono";
import {
    createKnowledgeSource,
    findAllKnowledgeSource,
    findKnowledgeEngine,
    findKnowledgeNote,
    findKnowledgeSourceById,
    removeKnowledgeSource,
    searchKnowledgeController,
    testExternalRagCandidate,
    testKnowledgeEngine,
    testKnowledgeSourceById,
    triggerKnowledgeReindex,
    triggerKnowledgeSourceSync,
    updateKnowledgeEngine,
    updateKnowledgeSource,
} from "./knowledge.controller.js";

export const knowledgeRouter = new Hono();

knowledgeRouter.get("/engine", findKnowledgeEngine);
knowledgeRouter.put("/engine", updateKnowledgeEngine);
knowledgeRouter.post("/engine/test", testKnowledgeEngine);
knowledgeRouter.post("/engine/reindex", triggerKnowledgeReindex);

knowledgeRouter.get("/search", searchKnowledgeController);
knowledgeRouter.get("/source", findAllKnowledgeSource);
knowledgeRouter.post("/source", createKnowledgeSource);
// Register static test route before parameterized id route so Hono matches it first.
knowledgeRouter.post("/source/test", testExternalRagCandidate);
knowledgeRouter.get("/source/:id", findKnowledgeSourceById);
knowledgeRouter.put("/source/:id", updateKnowledgeSource);
knowledgeRouter.delete("/source/:id", removeKnowledgeSource);
knowledgeRouter.post("/source/:id/test", testKnowledgeSourceById);
knowledgeRouter.post("/source/:id/sync", triggerKnowledgeSourceSync);
knowledgeRouter.get("/source/:id/note", findKnowledgeNote);
