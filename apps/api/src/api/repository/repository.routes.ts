import { Hono } from "hono";
import type { AuthVariables } from "../auth/auth.middleware.js";
import { requireRole } from "../auth/permission.js";
import {
    findAllRepositoryController,
    findById as findRepositoryById,
    createRepository,
    updateRepository,
    bulkUpdateRepository,
    updateWebhookSecret,
    updateWebhookSigningToken,
    refreshRepositoryPath,
    findBotUsername,
    removeRepository,
} from "./repository.controller.js";

export const repositoryRouter = new Hono<{ Variables: AuthVariables }>();

const requireMaintainerOrAdmin = requireRole(["admin", "maintainer"]);

repositoryRouter.get("/", findAllRepositoryController);
repositoryRouter.get("/:id", findRepositoryById);
repositoryRouter.get("/:id/bot-username", findBotUsername);
repositoryRouter.post("/", requireMaintainerOrAdmin, createRepository);
repositoryRouter.put("/:id", requireMaintainerOrAdmin, updateRepository);
repositoryRouter.patch("/bulk", requireMaintainerOrAdmin, bulkUpdateRepository);
repositoryRouter.patch("/:id/webhook-secret", requireMaintainerOrAdmin, updateWebhookSecret);
repositoryRouter.patch("/:id/webhook-signing-token", requireMaintainerOrAdmin, updateWebhookSigningToken);
repositoryRouter.post("/:id/refresh-path", requireMaintainerOrAdmin, refreshRepositoryPath);
repositoryRouter.delete("/:id", requireMaintainerOrAdmin, removeRepository);
