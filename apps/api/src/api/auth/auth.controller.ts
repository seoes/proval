import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
    oidcLoginErrorMessage,
    type AuthCredentialInput,
    type InstanceSettingUpdateInput,
    type InstanceUserPromptUpdateInput,
    type OidcSettingInput,
    type RecoveryInput,
    type SsoOptionUpdateInput,
} from "@proval/types";
import { authService, SESSION_COOKIE_NAME } from "./auth.service.js";
import { OIDC_STATE_TTL_SECOND, oidcService } from "./oidc.service.js";
import { logError } from "../../util/log.js";
import type { AuthVariables } from "./auth.middleware.js";

function sessionSettings() {
    return {
        path: "/",
        httpOnly: true,
        sameSite: "Lax" as const,
        secure: process.env.COOKIE_SECURE === "true",
    };
}

const OIDC_STATE_COOKIE_NAME = "proval_oidc_state";
const OIDC_STATE_COOKIE_SETTING = { ...sessionSettings(), path: "/api/auth/oidc" };

function setSessionCookie(c: Context, token: string, expiresAt: Date) {
    setCookie(c, SESSION_COOKIE_NAME, token, { ...sessionSettings(), expires: expiresAt });
}

function clearSessionCookie(c: Context) {
    deleteCookie(c, SESSION_COOKIE_NAME, { ...sessionSettings() });
}

function findOidcRedirectUri(c: Context): string {
    // Behind a reverse proxy the public origin arrives in forwarded headers. The provider rejects any
    // redirect URI that was not registered, so a spoofed header only breaks the attempt.
    const requestUrl = new URL(c.req.url);
    const forwardedProtocol = c.req.header("x-forwarded-proto")?.split(",")[0].trim().toLowerCase();
    const forwardedHost = c.req.header("x-forwarded-host")?.split(",")[0].trim();
    const protocol =
        forwardedProtocol === "http" || forwardedProtocol === "https"
            ? forwardedProtocol
            : requestUrl.protocol.slice(0, -1);
    const host = forwardedHost && /^[^\s/?#@\\]+$/.test(forwardedHost) ? forwardedHost : requestUrl.host;
    return `${protocol}://${host}/api/auth/oidc/callback`;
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
        if (msg === "Password sign in is turned off. Use SSO") {
            return c.json({ error: msg }, 403);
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
                "isAuthEnabled, isRegistrationEnabled, isRerunInterruptedActivity and isWaitForRunningActivityOnShutdown are required"
        ) {
            return c.json({ error: msg }, 400);
        }
        throw e;
    }
};

export const setPassword = async (c: Context<{ Variables: AuthVariables }>) => {
    const user = c.get("user");
    if (!user) {
        return c.json({ error: "Unauthorized" }, 401);
    }
    const body = await c.req.json<{ password?: string }>();
    try {
        await oidcService.setPassword(user.id, body.password);
        return c.json({ ok: true }, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === "Password must be at least 8 characters") {
            return c.json({ error: msg }, 400);
        }
        if (msg === "Password is already set") {
            return c.json({ error: msg }, 409);
        }
        throw e;
    }
};

export const recoverAuth = async (c: Context<{ Variables: AuthVariables }>) => {
    const body = await c.req.json<RecoveryInput>();
    try {
        await oidcService.recoverAdmin(body);
        return c.json({ ok: true }, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === "Password must be at least 8 characters") {
            return c.json({ error: msg }, 400);
        }
        if (msg === "Invalid email or recovery key") {
            return c.json({ error: msg }, 401);
        }
        throw e;
    }
};

export const createRecoveryKey = async (c: Context<{ Variables: AuthVariables }>) => {
    return c.json({ recoveryKey: await oidcService.createRecoveryKey() }, 201);
};

export const putSsoOption = async (c: Context<{ Variables: AuthVariables }>) => {
    const body = await c.req.json<SsoOptionUpdateInput>();
    try {
        // checkIfAdmin passed and api tokens cannot reach this route, so both the user and the cookie exist.
        const updated = await oidcService.updateSsoOption(body, c.get("user")!, getCookie(c, SESSION_COOKIE_NAME)!);
        return c.json(updated, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === "isSsoRequired and isSsoRegistrationEnabled are required") {
            return c.json({ error: msg }, 400);
        }
        if (
            msg === "Set up SSO first" ||
            msg === "Connect your own account to SSO first" ||
            msg === "Create a recovery key first"
        ) {
            return c.json({ error: msg }, 409);
        }
        throw e;
    }
};

export const removeOidcSetting = async (c: Context<{ Variables: AuthVariables }>) => {
    try {
        await oidcService.removeOidcSetting();
        return c.json({ ok: true }, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === "Turn off Require SSO before removing SSO") {
            return c.json({ error: msg }, 409);
        }
        throw e;
    }
};

/** Signs in, or connects the signed in user, with the saved SSO setting. */
export const startOidcLogin = async (c: Context<{ Variables: AuthVariables }>) => {
    const user = c.get("user");
    try {
        const result = await oidcService.startOidcLogin(findOidcRedirectUri(c), c.req.query("next"), user);
        setCookie(c, OIDC_STATE_COOKIE_NAME, result.stateCookie, {
            ...OIDC_STATE_COOKIE_SETTING,
            maxAge: OIDC_STATE_TTL_SECOND,
        });
        return c.redirect(result.url);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg !== "oidc_unavailable") {
            logError("Failed to start OIDC login", e);
        }
        return c.redirect(`${user ? "/settings" : "/login"}?error=oidc_unavailable`);
    }
};

/** Starts a sign in with the setting the admin entered. The callback saves it. */
export const startOidcConfigure = async (c: Context<{ Variables: AuthVariables }>) => {
    const body = await c.req.json<OidcSettingInput>();
    try {
        const result = await oidcService.startOidcLogin(findOidcRedirectUri(c), undefined, c.get("user"), body);
        setCookie(c, OIDC_STATE_COOKIE_NAME, result.stateCookie, {
            ...OIDC_STATE_COOKIE_SETTING,
            maxAge: OIDC_STATE_TTL_SECOND,
        });
        return c.json({ url: result.url }, 200);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (
            msg === "Issuer URL, client ID and client secret are required" ||
            msg === "Issuer URL must be an absolute http or https URL" ||
            msg === "OIDC scopes must include openid"
        ) {
            return c.json({ error: msg }, 400);
        }
        // Discovery failed. The provider message tells the admin what to fix in the form.
        logError("Failed to start OIDC configuration", e);
        return c.json({ error: `Could not reach the identity provider. ${msg}` }, 400);
    }
};

export const completeOidcLogin = async (c: Context<{ Variables: AuthVariables }>) => {
    const state = oidcService.readOidcState(getCookie(c, OIDC_STATE_COOKIE_NAME));
    deleteCookie(c, OIDC_STATE_COOKIE_NAME, OIDC_STATE_COOKIE_SETTING);
    try {
        const result = await oidcService.completeOidcLogin(new URL(c.req.url).search, state, c.get("user"));
        if (result.session) {
            setSessionCookie(c, result.session.token, result.session.expiresAt);
        }
        return c.redirect(result.nextPath);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const isKnown = Object.hasOwn(oidcLoginErrorMessage, msg);
        if (!isKnown) {
            logError("OIDC login failed", e);
        }
        // Send errors back to the page that started the attempt.
        const errorPath = { login: "/login", link: "/settings", configure: "/settings/sso" }[state?.intent ?? "login"];
        return c.redirect(`${errorPath}?error=${isKnown ? msg : "oidc_failed"}`);
    }
};
