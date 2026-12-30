import { Hono } from "hono";
import type { AuthVariables } from "../auth/auth.middleware.js";
import { requireRole } from "../auth/permission.js";
import * as appController from "./app.controller.js";
import * as installationController from "./installation.controller.js";

export const githubRouter = new Hono<{ Variables: AuthVariables }>();

const requireAdmin = requireRole(["admin"]);

// App routes
githubRouter.get("/app", appController.getGitHubApp);
githubRouter.post("/app", requireAdmin, appController.createGitHubApp);
githubRouter.post("/app/test", requireAdmin, appController.testGitHubApp);
githubRouter.delete("/app", requireAdmin, appController.deleteGitHubApp);
githubRouter.post("/app/callback", requireAdmin, appController.handleGitHubAppCallback);
githubRouter.post("/app/setup", requireAdmin, installationController.handleSetup);

// App-scoped installation routes
githubRouter.get("/app/:id/installation", installationController.getInstallationList);
githubRouter.get("/app/:id/installation/:installationId", installationController.getInstallation);
githubRouter.get("/app/:id/installation/:installationId/repository", installationController.getRepositoryList);
githubRouter.delete("/app/:id/installation/:installationId", requireAdmin, installationController.deleteInstallation);
githubRouter.get("/app/:id/install-url", installationController.getInstallUrl);
