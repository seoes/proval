import { Hono } from "hono";
import {
    findAllModelProvider,
    findModelProviderById,
    listModelProviderModels,
    createModelProvider,
    updateModelProvider,
    updateModelProviderApiKey,
    verifyModelProviderConfig,
    removeModelProvider,
    startOAuth,
    getOAuth,
    cancelOAuth,
    verifySavedModelProvider,
    resetModelProviderQuota,
} from "./model.controller.js";
import type { AuthVariables } from "../auth/auth.middleware.js";
import { requireRole } from "../auth/permission.js";

export const modelProviderRouter = new Hono<{ Variables: AuthVariables }>();
const canMutateModelProvider = requireRole(["admin", "maintainer"]);

modelProviderRouter.post("/oauth/attempt", canMutateModelProvider, startOAuth);
modelProviderRouter.get("/oauth/attempt/:attemptId", canMutateModelProvider, getOAuth);
modelProviderRouter.delete("/oauth/attempt/:attemptId", canMutateModelProvider, cancelOAuth);
modelProviderRouter.post("/:id{\\d+}/verify", canMutateModelProvider, verifySavedModelProvider);
modelProviderRouter.get("/", findAllModelProvider);
modelProviderRouter.get("/:id{\\d+}/model", listModelProviderModels);
modelProviderRouter.get("/:id{\\d+}", findModelProviderById);
modelProviderRouter.post("/", canMutateModelProvider, createModelProvider);
modelProviderRouter.post("/verify", canMutateModelProvider, verifyModelProviderConfig);
modelProviderRouter.delete("/:id", canMutateModelProvider, removeModelProvider);
modelProviderRouter.put("/:id", canMutateModelProvider, updateModelProvider);
modelProviderRouter.patch("/:id/api-key", canMutateModelProvider, updateModelProviderApiKey);
modelProviderRouter.post("/:id/rate-limit/reset", canMutateModelProvider, resetModelProviderQuota);
