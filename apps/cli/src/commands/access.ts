import type { AccessProvider, AccessResponse, GitProviderRepositoryListResponse } from "@proval/types";
import { formatValue, render, renderOne, type Column } from "../output.js";
import {
    flagString,
    parsePositiveInteger,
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

const autoCreateConfigKeyList = [
    "defaultWebhookSecret",
    "defaultWebhookSigningToken",
    "defaultModelProviderId",
    "defaultAutoRetry",
    "defaultMaxRetries",
    "defaultModelName",
    "defaultLanguage",
    "defaultPrEnabled",
    "defaultPrMinAccessLevel",
    "defaultPrInlineReview",
    "defaultPrReviewOnPush",
    "defaultPrReviewOnTrigger",
    "defaultPrReviewOnReviewer",
    "defaultPrReviewOnClose",
    "defaultPrIgnoreDraft",
    "defaultPrReplyEnabled",
    "defaultPrMentionOnly",
    "defaultIssueEnabled",
    "defaultIssueMinAccessLevel",
    "defaultIssueCommentOnOpenEnabled",
    "defaultIssueLabelOnOpenEnabled",
    "defaultIssueReplyEnabled",
    "defaultIssueMentionOnly",
] as const;

const autoCreateConfigKeySet = new Set<string>(autoCreateConfigKeyList);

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
                "proval access auto-create enable <id> --config <json> | proval access auto-create disable <id> --yes",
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
        const configText = flagString(context.flagMap, "config");
        if (configText === undefined) {
            throw new UsageError("proval access auto-create enable <id> --config <json>");
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(configText);
        } catch {
            throw new UsageError("--config must be valid JSON");
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new UsageError("--config must be a JSON object of default* fields");
        }
        const configRecord = parsed as Record<string, unknown>;
        for (const key of Object.keys(configRecord)) {
            if (!autoCreateConfigKeySet.has(key)) {
                throw new UsageError(`unknown --config key: ${key}. Only default* fields are allowed.`);
            }
        }
        const current = await context.client.get<AccessResponse>(`/access/${id}`);
        const body = buildAccessUpdateBody(current, { ...configRecord, autoCreateEnabled: true });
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
