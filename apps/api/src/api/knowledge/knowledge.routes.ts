import { Hono } from "hono";
import type { AuthVariables } from "../auth/auth.middleware.js";
import { requireRole } from "../auth/permission.js";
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

export const knowledgeRouter = new Hono<{ Variables: AuthVariables }>();

const requireMaintainerOrAdmin = requireRole(["admin", "maintainer"]);

knowledgeRouter.get("/engine", findKnowledgeEngine);
knowledgeRouter.put("/engine", requireMaintainerOrAdmin, updateKnowledgeEngine);
knowledgeRouter.post("/engine/test", requireMaintainerOrAdmin, testKnowledgeEngine);
knowledgeRouter.post("/engine/reindex", requireMaintainerOrAdmin, triggerKnowledgeReindex);

knowledgeRouter.get("/search", searchKnowledgeController);
knowledgeRouter.get("/source", findAllKnowledgeSource);
knowledgeRouter.post("/source", requireMaintainerOrAdmin, createKnowledgeSource);
// Register static test route before parameterized id route so Hono matches it first.
knowledgeRouter.post("/source/test", requireMaintainerOrAdmin, testExternalRagCandidate);
knowledgeRouter.get("/source/:id", findKnowledgeSourceById);
knowledgeRouter.put("/source/:id", requireMaintainerOrAdmin, updateKnowledgeSource);
knowledgeRouter.delete("/source/:id", requireMaintainerOrAdmin, removeKnowledgeSource);
knowledgeRouter.post("/source/:id/test", requireMaintainerOrAdmin, testKnowledgeSourceById);
knowledgeRouter.post("/source/:id/sync", requireMaintainerOrAdmin, triggerKnowledgeSourceSync);
knowledgeRouter.get("/source/:id/note", findKnowledgeNote);
