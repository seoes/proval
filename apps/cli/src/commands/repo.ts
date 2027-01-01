import type { AccessResponse, GitProviderRepositoryListResponse, RepositoryResponse } from "@proval/types";
import { formatValue, render, renderOne, type Column } from "../output.js";
import {
    flagBoolean,
    flagString,
    parsePositiveInteger,
    readSecret,
    requireConfirmation,
    type CommandContext,
    UsageError,
} from "./shared.js";

const columnList: Column<RepositoryResponse>[] = [
    { header: "id", value: (r) => String(r.id), numeric: true },
    { header: "path", value: (r) => r.path },
    { header: "pr", value: (r) => formatValue(r.prEnabled) },
    { header: "mode", value: (r) => r.prReviewOnPush },
    { header: "trigger", value: (r) => formatValue(r.prReviewOnTrigger) },
    { header: "prompt", value: (r) => (r.userPrompt ? "custom" : "default") },
];

/**
 * Only ever sends the fields being changed. Sending a whole repository back
 * makes the server mint a new git provider access token and revoke the old
 * one, because provider, gitProviderRepositoryId and gitProviderAccessId are
 * all present. That is why this never does a read, modify, write round trip.
 */
const settableFieldMap: Record<string, (raw: string) => unknown> = {
    prEnabled: parseBoolean,
    prReviewOnTrigger: parseBoolean,
    prReviewOnReviewer: parseBoolean,
    prInlineReview: parseBoolean,
    prIgnoreDraft: parseBoolean,
    prApprovalEnabled: parseBoolean,
    prReplyEnabled: parseBoolean,
    prMentionOnly: parseBoolean,
    issueEnabled: parseBoolean,
    issueCommentOnOpenEnabled: parseBoolean,
    issueLabelOnOpenEnabled: parseBoolean,
    issueReplyEnabled: parseBoolean,
    issueMentionOnly: parseBoolean,
    autoRetry: parseBoolean,
    prTriageEnabled: parseBoolean,
    prArtifactEnabled: parseBoolean,
    maxRetries: parseMaxRetries,
    prReviewOnPush: parseReviewMode,
    prReviewOnClose: parsePrReviewOnClose,
    prAllowedTargetBranchList: parseBranchList,
    prMinAccessLevel: parseWholeNumber,
    issueMinAccessLevel: parseWholeNumber,
    modelProviderId: (raw) => parsePositiveInteger(raw, "model provider id"),
    reasoningEffort: (raw) => (raw.trim().length === 0 ? null : raw),
    modelName: (raw) => raw,
    language: (raw) => raw,
    userPrompt: (raw) => raw,
};

function parseBoolean(raw: string): boolean {
    if (raw === "true" || raw === "yes" || raw === "on") return true;
    if (raw === "false" || raw === "no" || raw === "off") return false;
    throw new UsageError(`expected true or false, got ${raw}`);
}

function parseReviewMode(raw: string): string {
    if (raw !== "off" && raw !== "on_first_push" && raw !== "on_every_push") {
        throw new UsageError("prReviewOnPush must be off, on_first_push or on_every_push");
    }
    return raw;
}

function parsePrReviewOnClose(raw: string): string {
    if (raw !== "continue" && raw !== "continue_if_started" && raw !== "cancel") {
        throw new UsageError("prReviewOnClose must be continue, continue_if_started or cancel");
    }
    return raw;
}

function parseMaxRetries(raw: string): number {
    const value = parseWholeNumber(raw);
    if (value !== 1 && value !== 2 && value !== 3) {
        throw new UsageError("maxRetries must be 1, 2 or 3");
    }
    return value;
}

function parseBranchList(raw: string): string[] {
    return raw
        .split(",")
        .map((branch) => branch.trim())
        .filter((branch) => branch.length > 0);
}

function parseWholeNumber(raw: string): number {
    const value = Number.parseInt(raw, 10);
    if (!Number.isInteger(value) || String(value) !== raw) {
        throw new UsageError(`expected a whole number, got ${raw}`);
    }
    return value;
}

/** Accepts either Proval's numeric id or the repository path, which is what a person remembers. */
export async function resolveRepository(context: CommandContext, reference: string): Promise<RepositoryResponse> {
    const list = await context.client.get<RepositoryResponse[]>("/repository");
    const byId = /^\d+$/.test(reference) ? list.find((row) => row.id === Number(reference)) : undefined;
    const match = byId ?? list.find((row) => row.path === reference);
    if (!match) {
        throw new UsageError(`no repository matches ${reference}`);
    }
    return match;
}

async function addRepository(context: CommandContext): Promise<void> {
    const accessText = flagString(context.flagMap, "access");
    const repositoryText = flagString(context.flagMap, "repository");
    const modelProviderText = flagString(context.flagMap, "model-provider");
    const modelName = flagString(context.flagMap, "model-name")?.trim();
    if (!accessText || !repositoryText || !modelProviderText || !modelName) {
        throw new UsageError(
            "proval repo add --access <id> --repository <id|fullName> --model-provider <id> --model-name <name> (--secret-stdin|--secret-file <path>) [--signing-token]",
        );
    }
    const accessId = parsePositiveInteger(accessText, "access id");
    const modelProviderId = parsePositiveInteger(modelProviderText, "model provider id");

    const access = await context.client.get<AccessResponse>(`/access/${accessId}`);
    const signingToken = flagBoolean(context.flagMap, "signing-token");
    if (signingToken && access.provider !== "gitlab") {
        throw new UsageError("--signing-token is only supported for GitLab connections");
    }
    const secret = await readSecret(context.flagMap);
    const repositoryList = await context.client.get<GitProviderRepositoryListResponse[]>(
        `/access/${accessId}/repository`,
    );
    const byId = /^[1-9]\d*$/.test(repositoryText)
        ? repositoryList.find((row) => row.id === Number(repositoryText))
        : undefined;
    const target = byId ?? repositoryList.find((row) => row.fullName === repositoryText);
    if (!target) {
        throw new UsageError(`no repository matches ${repositoryText} for access ${accessId}`);
    }
    if (target.alreadyConnected) {
        throw new UsageError(`repository ${target.fullName} is already connected`);
    }

    const created = await context.client.post<RepositoryResponse>("/repository", {
        provider: access.provider,
        path: target.fullName,
        description: target.description,
        gitProviderAccessId: accessId,
        gitProviderRepositoryId: target.id,
        modelProviderId,
        modelName,
        ...(signingToken ? { webhookSigningToken: secret } : { webhookSecret: secret }),
    });
    context.write(renderOne(context.mode, created));
    const docsPath = access.provider === "gitlab" ? "/docs/gitlab" : "/docs/forgejo";
    process.stderr.write(`Register the webhook in your Git host manually. See https://proval.app${docsPath}\n`);
}

export async function runRepoCommand(context: CommandContext): Promise<void> {
    const [verb, reference, field, value] = context.argumentList;

    if (!verb || verb === "list") {
        const filter = flagString(context.flagMap, "match");
        let list = await context.client.get<RepositoryResponse[]>("/repository");
        if (filter) list = list.filter((row) => row.path.includes(filter));
        list.sort((a, b) => a.path.localeCompare(b.path));
        context.write(render(context.mode, list, columnList));
        return;
    }

    if (verb === "add") {
        await addRepository(context);
        return;
    }

    if (!reference) {
        throw new UsageError(`proval repo ${verb} needs a repository id or path`);
    }
    if (verb === "delete") {
        requireConfirmation(context.flagMap, `Delete repository ${reference}? Pass --yes to confirm.`);
    }
    const repository = await resolveRepository(context, reference);

    if (verb === "show") {
        context.write(renderOne(context.mode, repository));
        return;
    }

    if (verb === "enable" || verb === "disable") {
        const updated = await context.client.put<RepositoryResponse>(`/repository/${repository.id}`, {
            prEnabled: verb === "enable",
        });
        context.write(
            renderOne(context.mode, {
                id: updated.id,
                path: updated.path,
                prEnabled: updated.prEnabled,
            }),
        );
        return;
    }

    if (verb === "set") {
        if (!field || value === undefined) {
            throw new UsageError("proval repo set <repo> <field> <value>");
        }
        const parse = settableFieldMap[field];
        if (!parse) {
            throw new UsageError(`cannot set ${field}. Settable: ${Object.keys(settableFieldMap).sort().join(", ")}`);
        }
        const updated = await context.client.put<RepositoryResponse>(`/repository/${repository.id}`, {
            [field]: parse(value),
        });
        context.write(
            renderOne(context.mode, {
                id: updated.id,
                path: updated.path,
                [field]: (updated as Record<string, unknown>)[field],
            }),
        );
        return;
    }

    if (verb === "delete") {
        const response = await context.client.delete<{ message: string }>(`/repository/${repository.id}`);
        context.write(renderOne(context.mode, response));
        return;
    }

    if (verb === "refresh-path") {
        const response = await context.client.post<{ path: string }>(`/repository/${repository.id}/refresh-path`);
        context.write(renderOne(context.mode, response));
        return;
    }

    if (verb === "webhook-secret" || verb === "webhook-signing-token") {
        const secret = await readSecret(context.flagMap);
        const response = await context.client.patch<{ message: string }>(`/repository/${repository.id}/${verb}`, {
            value: secret,
        });
        context.write(renderOne(context.mode, response));
        return;
    }

    if (verb === "bot") {
        const response = await context.client.get<{ username: string }>(`/repository/${repository.id}/bot-username`);
        context.write(renderOne(context.mode, response));
        return;
    }

    throw new UsageError(`unknown command: repo ${verb}`);
}
