import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
    userRoleValueList,
    type AuthCredentialInput,
    type InstanceSettingApplyReviewDefaultInput,
    type InstanceSettingUpdateInput,
    type InstanceUserPromptUpdateInput,
    type UserRole,
    type UserRoleUpdateInput,
} from "@proval/types";
import { authService, SESSION_COOKIE_NAME } from "./auth.service.js";
import type { AuthVariables } from "./auth.middleware.js";

function sessionSettings() {
    return {
        path: "/",
        httpOnly: true,
        sameSite: "Lax" as const,
        secure: process.env.COOKIE_SECURE === "true",
    };
}

function setSessionCookie(c: Context, token: string, expiresAt: Date) {
    setCookie(c, SESSION_COOKIE_NAME, token, { ...sessionSettings(), expires: expiresAt });
}

function clearSessionCookie(c: Context) {
    deleteCookie(c, SESSION_COOKIE_NAME, { ...sessionSettings() });
}

export const getAuthMe = async (c: Context<{ Variables: AuthVariables }>) => {
    const user = c.get("user") ?? null;
    const me = await authService.getMe(user);
    return c.json(me, 200);
};

export const setupAuth = async (c: Context<{ Variables: AuthVariables }>) => {
    const body = await c.req.json<AuthCredentialInput>();
    try {
        const result = await authService.createInitialAdmin(body);
        setSessionCookie(c, result.token, result.expiresAt);
        return c.json({ user: result.user }, 201);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === "Setup already completed") {
            return c.json({ error: msg }, 409);
        }
        if (msg === "Email and password are required" || msg === "Password must be at least 8 characters") {
            return c.json({ error: msg }, 400);
        }
        if (msg === "Email already registered") {
            return c.json({ error: msg }, 409);
        }
        throw e;
    }
};

export const registerAuth = async (c: Context<{ Variables: AuthVariables }>) => {
    const body = await c.req.json<AuthCredentialInput>();
    try {
        const result = await authService.registerUser(body);
        setSessionCookie(c, result.token, result.expiresAt);
        return c.json({ user: result.user }, 201);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (
            msg === "Initial setup required" ||
            msg === "Registration requires authentication to be enabled" ||
            msg === "Registration is disabled"
        ) {
            return c.json({ error: msg }, 403);
        }
        if (msg === "Email and password are required" || msg === "Password must be at least 8 characters") {
            return c.json({ error: msg }, 400);
        }
        if (msg === "Email already registered") {
            return c.json({ error: msg }, 409);
        }
        throw e;
    }
};

export const loginAuth = async (c: Context<{ Variables: AuthVariables }>) => {
    const body = await c.req.json<AuthCredentialInput>();
    try {
        const result = await authService.login(body);
        setSessionCookie(c, result.token, result.expiresAt);
        return c.json({ user: result.user }, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === "Email and password are required") {
            return c.json({ error: msg }, 400);
        }
        if (msg === "Invalid email or password") {
            return c.json({ error: msg }, 401);
        }
        throw e;
    }
};

export const logoutAuth = async (c: Context<{ Variables: AuthVariables }>) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    if (token) {
        await authService.deleteSession(token);
    }
    clearSessionCookie(c);
    return c.json({ ok: true }, 200);
};

export const getSettings = async (c: Context<{ Variables: AuthVariables }>) => {
    const setting = await authService.getOrCreateInstanceSetting();
    return c.json(authService.toInstanceSettingResponse(setting), 200);
};

export const findUserList = async (c: Context<{ Variables: AuthVariables }>) => {
    return c.json(await authService.findUserList(), 200);
};

export const removeUser = async (c: Context<{ Variables: AuthVariables }>) => {
    const actor = c.get("user");
    const id = c.req.param("id");
    if (!actor || !id) {
        return c.json({ error: "Unauthorized" }, 401);
    }
    try {
        await authService.removeUser(id, actor.id);
        return c.json({ message: "User deleted" }, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === "User not found") {
            return c.json({ error: msg }, 404);
        }
        if (msg === "Cannot delete the signed-in user" || msg === "Cannot delete the last admin") {
            return c.json({ error: msg }, 409);
        }
        throw e;
    }
};

export const updateUserRole = async (c: Context<{ Variables: AuthVariables }>) => {
    const actor = c.get("user");
    const id = c.req.param("id");
    if (!actor || !id) {
        return c.json({ error: "Unauthorized" }, 401);
    }
    const body = await c.req.json<Partial<UserRoleUpdateInput>>().catch(() => null);
    const role = body?.role;
    if (typeof role !== "string" || !userRoleValueList.includes(role as UserRole)) {
        return c.json({ error: "Invalid role" }, 400);
    }
    try {
        const updated = await authService.updateUserRole(id, role as UserRole, actor.id);
        return c.json(updated, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === "Invalid role") {
            return c.json({ error: msg }, 400);
        }
        if (msg === "User not found") {
            return c.json({ error: msg }, 404);
        }
        if (msg === "Cannot change the signed-in user role" || msg === "Cannot demote the last admin") {
            return c.json({ error: msg }, 409);
        }
        throw e;
    }
};

export const putUserPrompt = async (c: Context<{ Variables: AuthVariables }>) => {
    const setting = await authService.getOrCreateInstanceSetting();
    if (setting.authEnabled) {
        const user = c.get("user");
        if (!user) {
            return c.json({ error: "Unauthorized" }, 401);
        }
        if (user.role !== "admin") {
            return c.json({ error: "Admin access required" }, 403);
        }
    }
    const body = await c.req.json<InstanceUserPromptUpdateInput>().catch(() => null);
    try {
        const updated = await authService.updateUserPrompt(body);
        return c.json(updated, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.startsWith("Custom instructions")) {
            return c.json({ error: msg }, 400);
        }
        throw e;
    }
};

export const putSettings = async (c: Context<{ Variables: AuthVariables }>) => {
    const body = await c.req.json<InstanceSettingUpdateInput>();
    try {
        const updated = await authService.updateInstanceSetting(body);
        return c.json(updated, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (
            msg === "Registration cannot be enabled while authentication is disabled" ||
            msg ===
                "isAuthEnabled, isRegistrationEnabled, isRerunInterruptedActivity and isWaitForRunningActivityOnShutdown are required" ||
            msg.startsWith("Custom instructions") ||
            msg.startsWith("defaultLanguage")
        ) {
            return c.json({ error: msg }, 400);
        }
        throw e;
    }
};

export const applyReviewDefaults = async (c: Context<{ Variables: AuthVariables }>) => {
    const body = await c.req.json<InstanceSettingApplyReviewDefaultInput>();
    try {
        const result = await authService.applyReviewDefaultToRepositoryList(body);
        return c.json(result, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === "Select at least one default to apply") {
            return c.json({ error: msg }, 400);
        }
        throw e;
    }
};
