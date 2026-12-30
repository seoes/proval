import { Hono } from "hono";
import type { AuthVariables } from "../auth/auth.middleware.js";
import { requireRole } from "../auth/permission.js";
import {
    createAccess,
    deleteAccessById,
    getAccessById,
    getAccessList,
    getRepositoryListByAccessId,
    testAccess,
    testAccessCredentials,
    updateAccessById,
    updateAccessTokenById,
} from "./access.controller";

export const accessRouter = new Hono<{ Variables: AuthVariables }>();

const requireAdmin = requireRole(["admin"]);

accessRouter.get("/", getAccessList);
accessRouter.get("/:id", getAccessById);
accessRouter.get("/:id/repository", getRepositoryListByAccessId);
accessRouter.post("/", requireAdmin, createAccess);
accessRouter.post("/test", requireAdmin, testAccessCredentials);
accessRouter.put("/:id", requireAdmin, updateAccessById);
accessRouter.patch("/:id/access-token", requireAdmin, updateAccessTokenById);
accessRouter.delete("/:id", requireAdmin, deleteAccessById);
accessRouter.post("/:id/test", requireAdmin, testAccess);
