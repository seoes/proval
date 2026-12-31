import { Hono } from "hono";
import {
    getAuthMe,
    loginAuth,
    logoutAuth,
    registerAuth,
    setupAuth,
    getSettings,
    putSettings,
    putUserPrompt,
    setPassword,
    recoverAuth,
    createRecoveryKey,
    putSsoOption,
    removeOidcSetting,
    startOidcLogin,
    startOidcConfigure,
    completeOidcLogin,
} from "./auth.controller.js";
import { checkIfAdmin, type AuthVariables } from "./auth.middleware.js";

export const authRouter = new Hono<{ Variables: AuthVariables }>();

authRouter.get("/me", getAuthMe);
authRouter.post("/setup", setupAuth);
authRouter.post("/register", registerAuth);
authRouter.post("/login", loginAuth);
authRouter.post("/logout", logoutAuth);
authRouter.post("/password", setPassword);
authRouter.post("/recovery", recoverAuth);
authRouter.get("/oidc/start", startOidcLogin);
authRouter.get("/oidc/callback", completeOidcLogin);

export const settingsRouter = new Hono<{ Variables: AuthVariables }>();

settingsRouter.get("/", getSettings);
settingsRouter.put("/", checkIfAdmin, putSettings);
settingsRouter.put("/user-prompt", putUserPrompt);
settingsRouter.post("/sso", checkIfAdmin, startOidcConfigure);
settingsRouter.put("/sso", checkIfAdmin, putSsoOption);
settingsRouter.delete("/sso", checkIfAdmin, removeOidcSetting);
settingsRouter.post("/recovery-key", checkIfAdmin, createRecoveryKey);
