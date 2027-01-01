import { isValidMaxRetries } from "@proval/types";
import type { AccessProvider, AccessResponse, GitProviderRepositoryListResponse } from "@proval/types";
import { formatValue, render, renderOne, type Column } from "../output.js";
import {
    flagString,
    parsePositiveInteger,
    readFlagFile,
    readSecret,
    requireConfirmation,
    type CommandContext,
    UsageError,
} from "./shared.js";

const columnList: Column<AccessResponse>[] = [
    { header: "id", value: (r) => String(r.id), numeric: true },
    { header: "provider", value: (r) => r.provider },
    { header: "name", value: (r) => r.name },
    { header: "baseUrl", value: (r) => r.baseUrl },
    { header: "autoCreate", value: (r) => formatValue(r.autoCreateEnabled) },
];

const repositoryColumnList: Column<GitProviderRepositoryListResponse>[] = [
    { header: "id", value: (r) => String(r.id), numeric: true },
    { header: "fullName", value: (r) => r.fullName },
    { header: "defaultBranch", value: (r) => r.defaultBranch },
    { header: "connected", value: (r) => formatValue(r.alreadyConnected) },
];

type AutoCreateConfigValidator = (field: string, value: unknown) => unknown;

function validateBoolean(field: string, value: unknown): boolean {
    if (typeof value !== "boolean") {
        throw new UsageError(`${field} must be a boolean`);
    }
    return value;
}

function validateNonEmptyString(field: string, value: unknown): string {
    if (typeof value !== "string" || value.trim().length === 0) {
        throw new UsageError(`${field} must be a non-empty string`);
    }
    return value;
}

function validateAccessLevel(field: string, value: unknown): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 5) {
        throw new UsageError(`${field} must be an integer from 0 to 5`);
    }
    return value;
}

function validateOption(field: string, value: unknown, optionList: readonly string[]): string {
    if (typeof value !== "string" || !optionList.includes(value)) {
        throw new UsageError(`${field} must be one of: ${optionList.join(", ")}`);
    }
    return value;
}

const autoCreateConfigValidatorMap: Record<string, AutoCreateConfigValidator> = {
    defaultWebhookSecret: validateNonEmptyString,
    defaultWebhookSigningToken: (field, value) => {
        if (typeof value !== "string" || !value.startsWith("whsec_")) {
            throw new UsageError(`${field} must be a string that starts with whsec_`);
        }
        return value;
    },
    defaultModelProviderId: (field, value) => {
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
            throw new UsageError(`${field} must be a positive integer`);
        }
        return value;
    },
    defaultAutoRetry: validateBoolean,
    defaultMaxRetries: (field, value) => {
        if (!isValidMaxRetries(value)) {
            throw new UsageError(`${field} must be 1, 2 or 3`);
        }
        return value;
    },
    defaultModelName: validateNonEmptyString,
    defaultLanguage: validateNonEmptyString,
    defaultPrEnabled: validateBoolean,
    defaultPrMinAccessLevel: validateAccessLevel,
    defaultPrInlineReview: validateBoolean,
    defaultPrReviewOnPush: (field, value) => validateOption(field, value, ["off", "on_first_push", "on_every_push"]),
    defaultPrReviewOnTrigger: validateBoolean,
    defaultPrReviewOnReviewer: validateBoolean,
    defaultPrReviewOnClose: (field, value) =>
        validateOption(field, value, ["continue", "continue_if_started", "cancel"]),
    defaultPrIgnoreDraft: validateBoolean,
    defaultPrReplyEnabled: validateBoolean,
    defaultPrMentionOnly: validateBoolean,
    defaultIssueEnabled: validateBoolean,
    defaultIssueMinAccessLevel: validateAccessLevel,
    defaultIssueCommentOnOpenEnabled: validateBoolean,
    defaultIssueLabelOnOpenEnabled: validateBoolean,
    defaultIssueReplyEnabled: validateBoolean,
    defaultIssueMentionOnly: validateBoolean,
};

function parseAccessProvider(raw: string): AccessProvider {
    if (raw !== "gitlab" && raw !== "forgejo") {
        throw new UsageError("provider must be gitlab or forgejo");
    }
    return raw;
}

function buildAccessUpdateBody(access: AccessResponse, overrides: Record<string, unknown>): Record<string, unknown> {
    const {
        id: _id,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        hasDefaultWebhookSecret: _hasDefaultWebhookSecret,
        hasDefaultWebhookSigningToken: _hasDefaultWebhookSigningToken,
        ...rest
    } = access;
    return { ...rest, ...overrides };
}

export async function runAccessCommand(context: CommandContext): Promise<void> {
    const [verb, reference, field, value] = context.argumentList;

    if (!verb || verb === "list") {
        const providerText = flagString(context.flagMap, "provider");
        const provider = providerText === undefined ? undefined : parseAccessProvider(providerText);
        const list = await context.client.get<AccessResponse[]>("/access", { provider });
        context.write(render(context.mode, list, columnList));
        return;
    }

    if (verb === "add") {
        const providerText = flagString(context.flagMap, "provider");
        const name = flagString(context.flagMap, "name");
        const baseUrl = flagString(context.flagMap, "base-url");
        if (!providerText || !name || !baseUrl) {
            throw new UsageError(
                "proval access add --provider <gitlab|forgejo> --name <name> --base-url <url> (--secret-stdin|--secret-file <path>)",
            );
        }
        const provider = parseAccessProvider(providerText);
        const accessToken = await readSecret(context.flagMap);
        const created = await context.client.post<AccessResponse>("/access", { provider, name, baseUrl, accessToken });
        context.write(renderOne(context.mode, created));
        return;
    }

    if (verb === "check") {
        const providerText = flagString(context.flagMap, "provider");
        const baseUrl = flagString(context.flagMap, "base-url");
        if (!providerText || !baseUrl) {
            throw new UsageError(
                "proval access check --provider <gitlab|forgejo> --base-url <url> (--secret-stdin|--secret-file <path>)",
            );
        }
        const provider = parseAccessProvider(providerText);
        const accessToken = await readSecret(context.flagMap);
        const response = await context.client.post<{ success: boolean; message: string }>("/access/test", {
            provider,
            baseUrl,
            accessToken,
        });
        context.write(renderOne(context.mode, response));
        return;
    }

    if (verb === "auto-create") {
        const action = reference;
        if (action !== "enable" && action !== "disable") {
            throw new UsageError(
                "proval access auto-create enable <id> (--config <json>|--config-file <path>) | proval access auto-create disable <id> --yes",
            );
        }
        if (!field) {
            throw new UsageError(`proval access auto-create ${action} needs an access id`);
        }
        const id = parsePositiveInteger(field, "access id");
        if (action === "disable") {
            requireConfirmation(
                context.flagMap,
                `Disable auto create for access ${id}? Stored defaults and secrets will be cleared. Pass --yes to confirm.`,
            );
            const current = await context.client.get<AccessResponse>(`/access/${id}`);
            const body = buildAccessUpdateBody(current, { autoCreateEnabled: false });
            const updated = await context.client.put<AccessResponse>(`/access/${id}`, body);
            context.write(renderOne(context.mode, updated));
            return;
        }
        const hasConfig = Object.hasOwn(context.flagMap, "config");
        const hasConfigFile = Object.hasOwn(context.flagMap, "config-file");
        if (hasConfig === hasConfigFile) {
            throw new UsageError("proval access auto-create enable <id> (--config <json>|--config-file <path>)");
        }
        let configText = "";
        if (hasConfig) {
            const rawConfig = flagString(context.flagMap, "config");
            if (rawConfig === undefined) {
                throw new UsageError("--config needs a JSON object");
            }
            configText = rawConfig;
        } else {
            configText = await readFlagFile(context.flagMap, "config-file");
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(configText);
        } catch {
            throw new UsageError("config must be valid JSON");
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new UsageError("config must be a JSON object of default* fields");
        }
        const validatedConfig: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
            if (!Object.hasOwn(autoCreateConfigValidatorMap, key)) {
                throw new UsageError(`unknown config key: ${key}. Only default* fields are allowed.`);
            }
            validatedConfig[key] = autoCreateConfigValidatorMap[key](key, value);
        }
        const current = await context.client.get<AccessResponse>(`/access/${id}`);
        const body = buildAccessUpdateBody(current, { ...validatedConfig, autoCreateEnabled: true });
        // The API reports one missing default per request, and a new access has almost none of them.
        const missingList = Object.keys(autoCreateConfigValidatorMap).filter(
            (key) => key !== "defaultWebhookSecret" && key !== "defaultWebhookSigningToken" && (body[key] ?? "") === "",
        );
        const hasCredential =
            current.hasDefaultWebhookSecret ||
            validatedConfig.defaultWebhookSecret !== undefined ||
            (current.provider === "gitlab" &&
                (current.hasDefaultWebhookSigningToken || validatedConfig.defaultWebhookSigningToken !== undefined));
        if (!hasCredential) {
            missingList.unshift(
                current.provider === "gitlab"
                    ? "defaultWebhookSecret or defaultWebhookSigningToken"
                    : "defaultWebhookSecret",
            );
        }
        if (missingList.length > 0) {
            throw new UsageError(`config is missing: ${missingList.join(", ")}`);
        }
        const updated = await context.client.put<AccessResponse>(`/access/${id}`, body);
        context.write(renderOne(context.mode, updated));
        return;
    }

    if (!reference) {
        throw new UsageError(`proval access ${verb} needs an access id`);
    }
    const id = parsePositiveInteger(reference, "access id");

    if (verb === "show") {
        context.write(renderOne(context.mode, await context.client.get<AccessResponse>(`/access/${id}`)));
        return;
    }

    if (verb === "repository") {
        const list = await context.client.get<GitProviderRepositoryListResponse[]>(`/access/${id}/repository`);
        context.write(render(context.mode, list, repositoryColumnList));
        return;
    }

    if (verb === "test") {
        const response = await context.client.post<{ success: boolean; message: string }>(`/access/${id}/test`);
        context.write(renderOne(context.mode, response));
        return;
    }

    if (verb === "token") {
        const accessToken = await readSecret(context.flagMap);
        const response = await context.client.patch<{ message: string }>(`/access/${id}/access-token`, {
            value: accessToken,
        });
        context.write(renderOne(context.mode, response));
        return;
    }

    if (verb === "set") {
        if (!field || value === undefined) {
            throw new UsageError("proval access set <id> <name|baseUrl> <value>");
        }
        if (field !== "name" && field !== "baseUrl") {
            throw new UsageError("access set supports only name or baseUrl");
        }
        const current = await context.client.get<AccessResponse>(`/access/${id}`);
        const body = buildAccessUpdateBody(current, { [field]: value });
        const updated = await context.client.put<AccessResponse>(`/access/${id}`, body);
        context.write(renderOne(context.mode, updated));
        return;
    }

    if (verb === "delete") {
        requireConfirmation(context.flagMap, `Delete access ${id}? Pass --yes to confirm.`);
        const response = await context.client.delete<{ message: string }>(`/access/${id}`);
        context.write(renderOne(context.mode, response));
        return;
    }

    throw new UsageError(`unknown command: access ${verb}`);
}
