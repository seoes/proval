import { Hono } from "hono";
import {
    createKnowledgeSource,
    findAllKnowledgeSource,
    findKnowledgeNote,
    findKnowledgeSourceById,
    removeKnowledgeSource,
    searchKnowledgeController,
    triggerKnowledgeSourceSync,
    updateKnowledgeSource,
} from "./knowledge.controller.js";

export const knowledgeRouter = new Hono();

knowledgeRouter.get("/search", searchKnowledgeController);
knowledgeRouter.get("/source", findAllKnowledgeSource);
knowledgeRouter.post("/source", createKnowledgeSource);
knowledgeRouter.get("/source/:id", findKnowledgeSourceById);
knowledgeRouter.put("/source/:id", updateKnowledgeSource);
knowledgeRouter.delete("/source/:id", removeKnowledgeSource);
knowledgeRouter.post("/source/:id/sync", triggerKnowledgeSourceSync);
knowledgeRouter.get("/source/:id/note", findKnowledgeNote);
