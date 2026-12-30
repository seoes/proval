import type { Context, Handler } from "hono";
import { ModelProviderService } from "./model.service.js";
import type { ModelProviderResponse, SecretInput } from "@proval/types";
import { getCookie, setCookie } from "hono/cookie";
import { OAuthError, oauthService } from "./oauth.service.js";
import { ZodError } from "zod";
import { authService, SESSION_COOKIE_NAME } from "../auth/auth.service.js";
import { canEditOwnedResource } from "../auth/permission.js";
import { activityQueue } from "../activity/activity.queue.js";

async function getActorContext(c: Context) {
    const user = c.get("user") ?? null;
    const setting = await authService.getOrCreateInstanceSetting();
    return { user, isAuthEnabled: setting.authEnabled };
}

async function ensureCanEditProvider(c: Context, service: ModelProviderService, providerId: number) {
    const { user, isAuthEnabled } = await getActorContext(c);
    try {
        const provider = await service.findById(providerId);
        if (!canEditOwnedResource(user, provider.createdByUserId, isAuthEnabled)) {
            return c.json({ error: "Forbidden" }, 403);
        }
        return null;
    } catch (error) {
        if (error instanceof Error && error.message === "Model provider not found") {
            return c.json({ error: error.message }, 404);
        }
        throw error;
    }
}

function inputError(c: Context, error: unknown) {
    return c.json(
        {
            error:
                error instanceof ZodError
                    ? error.issues[0]?.message
                    : error instanceof Error
                      ? error.message
                      : "Request failed",
        },
        error instanceof OAuthError ? error.status : 400,
    );
}

function oauthOwner(c: Context, create = false): string {
    c.header("Cache-Control", "no-store");
    if (c.req.header("X-Proval-OAuth") !== "1") {
        throw new OAuthError("OAuth requests must originate from the Proval dashboard", 403);
    }
    let browser = getCookie(c, "proval_oauth_browser");
    if (!browser && create) {
        browser = crypto.randomUUID();
        setCookie(c, "proval_oauth_browser", browser, {
            path: "/api/model-provider",
            httpOnly: true,
            sameSite: "Strict",
            secure: process.env.COOKIE_SECURE === "true",
            maxAge: 86400,
        });
    }
    if (!browser) throw new OAuthError("Authorization attempt not found. Start again", 404);
    const session = c.get("user") ? getCookie(c, SESSION_COOKIE_NAME) : "anonymous";
    return JSON.stringify([browser, session]);
}

export const startOAuth: Handler = async (c) => {
    try {
        const owner = oauthOwner(c, true);
        const { user, isAuthEnabled } = await getActorContext(c);
        return c.json(await oauthService.start(owner, await c.req.json(), user, isAuthEnabled), 201);
    } catch (error) {
        return inputError(c, error);
    }
};

export const getOAuth: Handler = (c) => {
    try {
        return c.json(oauthService.get(oauthOwner(c), c.req.param("attemptId") ?? ""));
    } catch (error) {
        return inputError(c, error);
    }
};

export const cancelOAuth: Handler = (c) => {
    try {
        return c.json(oauthService.cancel(oauthOwner(c), c.req.param("attemptId") ?? ""));
    } catch (error) {
        return inputError(c, error);
    }
};

export const verifySavedModelProvider: Handler = async (c) => {
    try {
        const id = parseInt(c.req.param("id") ?? "");
        if (!id) {
            return c.json({ error: "Model provider ID is required" }, 400);
        }
        const service = new ModelProviderService();
        const forbidden = await ensureCanEditProvider(c, service, id);
        if (forbidden) return forbidden;
        const body = await c.req.json();
        await service.verifySaved(id, body.modelName);
        return c.json({ success: true, message: "Connection successful" });
    } catch (error) {
        return c.json({ success: false, message: error instanceof Error ? error.message : "Connection failed" }, 400);
    }
};

export const findAllModelProvider: Handler = async (c) => {
    const service = new ModelProviderService();
    const { user, isAuthEnabled } = await getActorContext(c);
    const list = await service.findAll();
    const response: ModelProviderResponse[] = list.map((item) => service.toResponse(item, user, isAuthEnabled));
    return c.json(response, 200);
};

export const findModelProviderById: Handler = async (c) => {
    const service = new ModelProviderService();
    const id = c.req.param("id");
    if (!id) {
        return c.json({ error: "Model provider ID is required" }, 400);
    }
    const { user, isAuthEnabled } = await getActorContext(c);
    const modelProvider = await service.findById(parseInt(id));
    return c.json(service.toResponse(modelProvider, user, isAuthEnabled), 200);
};

export const listModelProviderModels: Handler = async (c) => {
    const service = new ModelProviderService();
    const id = c.req.param("id");
    if (!id) {
        return c.json({ error: "Model provider ID is required" }, 400);
    }
    try {
        const result = await service.listModels(parseInt(id));
        return c.json(result, 200);
    } catch (error) {
        return c.json(
            { error: error instanceof Error ? error.message : "Failed to list models" },
            error instanceof Error && error.message === "Model provider not found" ? 404 : 500,
        );
    }
};

export const createModelProvider: Handler = async (c) => {
    const service = new ModelProviderService();
    const body = await c.req.json();
    try {
        const { user, isAuthEnabled } = await getActorContext(c);
        const modelProvider = await service.create(body, user?.id ?? null);
        return c.json(service.toResponse(modelProvider, user, isAuthEnabled), 201);
    } catch (error) {
        return inputError(c, error);
    }
};

export const updateModelProvider: Handler = async (c) => {
    const service = new ModelProviderService();
    const id = c.req.param("id");
    if (!id) {
        return c.json({ error: "Model provider ID is required" }, 400);
    }
    const providerId = parseInt(id);
    const forbidden = await ensureCanEditProvider(c, service, providerId);
    if (forbidden) return forbidden;
    const body = await c.req.json();
    try {
        const { user, isAuthEnabled } = await getActorContext(c);
        const modelProvider = await service.update(providerId, body);
        return c.json(service.toResponse(modelProvider, user, isAuthEnabled), 200);
    } catch (error) {
        return inputError(c, error);
    }
};

export const removeModelProvider: Handler = async (c) => {
    const service = new ModelProviderService();
    const id = c.req.param("id");
    if (!id) {
        return c.json({ error: "Model provider ID is required" }, 400);
    }
    const providerId = parseInt(id);
    const forbidden = await ensureCanEditProvider(c, service, providerId);
    if (forbidden) return forbidden;
    try {
        await service.remove(providerId);
        return c.json({ message: "Model provider deleted" }, 200);
    } catch (error) {
        return c.json({ error: error instanceof Error ? error.message : "Failed to delete" }, 400);
    }
};

export const updateModelProviderApiKey: Handler = async (c) => {
    const service = new ModelProviderService();
    const id = c.req.param("id");
    if (!id) {
        return c.json({ error: "Model provider ID is required" }, 400);
    }
    const providerId = parseInt(id);
    const forbidden = await ensureCanEditProvider(c, service, providerId);
    if (forbidden) return forbidden;
    const { value: apiKey } = await c.req.json<SecretInput>();
    if (!apiKey) {
        return c.json({ error: "API key is required" }, 400);
    }
    try {
        await service.updateApiKey(providerId, apiKey);
        return c.json({ message: "API key updated" }, 200);
    } catch (error) {
        return inputError(c, error);
    }
};

export const verifyModelProviderConfig: Handler = async (c: Context) => {
    const service = new ModelProviderService();
    const body = await c.req.json();

    const { provider, baseUrl, modelName, apiKey, timeoutSecond = 600 } = body;
    if (!baseUrl) {
        return c.json({ error: "Base URL is required for verification" }, 400);
    }
    if (!apiKey) {
        return c.json({ error: "API key is required for verification" }, 400);
    }
    if (!modelName) {
        return c.json({ error: "Model name is required for verification" }, 400);
    }
    if (provider !== "anthropic" && provider !== "openai" && provider !== "openai_responses") {
        return c.json({ error: "Invalid provider" }, 400);
    }

    try {
        await service.verifyConfig({ provider, baseUrl, modelName, apiKey, timeoutSecond });
        return c.json({ success: true, message: "Connection successful" }, 200);
    } catch (error) {
        if (error instanceof ZodError) return inputError(c, error);
        const message = error instanceof Error ? error.message : "Connection failed";
        return c.json({ success: false, message }, 401);
    }
};

export const resetModelProviderQuota: Handler = async (c: Context) => {
    const id = parseInt(c.req.param("id") ?? "");
    if (!id) {
        return c.json({ error: "Invalid model provider ID" }, 400);
    }
    const modelProviderService = new ModelProviderService();
    const forbidden = await ensureCanEditProvider(c, modelProviderService, id);
    if (forbidden) return forbidden;
    await modelProviderService.resetRateLimit(id);
    activityQueue.drain();
    return c.json({ message: "Quota reset" }, 200);
};
