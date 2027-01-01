import type {
    ActivityLogResponse,
    ActivityResponse,
    ActivityStatusResponse,
    ActivitySummaryResponse,
    ActivityRetryInput,
    ArtifactResponse,
    DashboardRange,
    Pagination,
} from "@proval/types";
import { formatValue, render, renderOne, type Column } from "../output.js";
import { resolveRepository } from "./repo.js";
import {
    flagBoolean,
    flagString,
    parsePositiveInteger,
    requireConfirmation,
    type CommandContext,
    UsageError,
} from "./shared.js";

interface ActivityRow {
    id: number;
    repositoryPath: string;
    type: string;
    status: string;
    targetIid: number;
    inputToken: number | null;
    outputToken: number | null;
    createdAt: string | number;
    completedAt: string | number | null;
}

const ACTIVITY_STATUS_LIST = ["queued", "started", "completed", "failed", "canceled"] as const;
const ACTIVITY_TYPE_LIST = ["pr_review", "pr_reply", "issue_open", "issue_reply"] as const;
const DASHBOARD_RANGE_LIST = ["24h", "7d", "30d", "mtd", "year"] as const;

const columnList: Column<ActivityRow>[] = [
    { header: "id", value: (r) => String(r.id), numeric: true },
    { header: "repository", value: (r) => r.repositoryPath },
    { header: "target", value: (r) => String(r.targetIid), numeric: true },
    { header: "type", value: (r) => r.type },
    { header: "status", value: (r) => r.status },
    { header: "input", value: (r) => formatTokenCount(r.inputToken), numeric: true },
];

const artifactColumnList: Column<ArtifactResponse>[] = [
    { header: "id", value: (r) => String(r.id), numeric: true },
    { header: "name", value: (r) => r.name },
    { header: "createdAt", value: (r) => formatValue(r.createdAt) },
];

function formatTokenCount(value: number | null): string {
    if (value === null || value === undefined) return "";
    if (value < 1000) return String(value);
    return `${(value / 1000).toFixed(1)}k`;
}

export async function runActivityCommand(
    context: CommandContext,
    wait: (milliseconds: number) => Promise<void> = (milliseconds) =>
        new Promise((resolve) => setTimeout(resolve, milliseconds)),
): Promise<void> {
    const [verb, reference] = context.argumentList;

    if (!verb || verb === "list") {
        const query: Record<string, string | number | undefined> = {};
        for (const [flagName, allowedList] of [
            ["status", ACTIVITY_STATUS_LIST],
            ["type", ACTIVITY_TYPE_LIST],
        ] as const) {
            const raw = flagString(context.flagMap, flagName);
            if (raw === undefined) continue;
            const valueList = raw
                .split(",")
                .map((part) => part.trim())
                .filter((part) => part.length > 0);
            if (valueList.length === 0) {
                throw new UsageError(`--${flagName} needs one of: ${allowedList.join(", ")}`);
            }
            for (const item of valueList) {
                if (!(allowedList as readonly string[]).includes(item)) {
                    throw new UsageError(`unknown ${flagName}: ${item}. Allowed: ${allowedList.join(", ")}`);
                }
            }
            query[flagName] = valueList.join(",");
        }
        const repositoryReference = flagString(context.flagMap, "repo");
        if (repositoryReference) {
            query.repository = /^[1-9]\d*$/.test(repositoryReference)
                ? parsePositiveInteger(repositoryReference, "repository id")
                : (await resolveRepository(context, repositoryReference)).id;
        }
        for (const dateFlag of ["from", "to"] as const) {
            const raw = flagString(context.flagMap, dateFlag);
            if (raw === undefined) continue;
            const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00`) : null;
            if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.getDate() !== Number(raw.slice(-2))) {
                throw new UsageError(`--${dateFlag} must be a date in YYYY-MM-DD format`);
            }
            query[dateFlag] = raw;
        }
        const pageRaw = flagString(context.flagMap, "page");
        if (pageRaw !== undefined) query.page = parsePositiveInteger(pageRaw, "page");
        const limitRaw = flagString(context.flagMap, "limit");
        query.limit = limitRaw !== undefined ? parsePositiveInteger(limitRaw, "limit") : 20;

        // The list endpoint answers Pagination<T>, whose items are under
        // itemList rather than data. Reading "data" returns nothing and looks
        // exactly like an empty result, which is a confusing way to be wrong.
        const page = await context.client.get<Pagination<ActivityRow>>("/activity", query);
        context.write(render(context.mode, page.itemList, columnList));
        return;
    }

    if (verb === "summary") {
        const range = flagString(context.flagMap, "range");
        if (range !== undefined && !(DASHBOARD_RANGE_LIST as readonly string[]).includes(range)) {
            throw new UsageError(`--range must be one of: ${DASHBOARD_RANGE_LIST.join(", ")}`);
        }
        const repositoryReference = flagString(context.flagMap, "repo");
        const repositoryId = repositoryReference
            ? /^[1-9]\d*$/.test(repositoryReference)
                ? parsePositiveInteger(repositoryReference, "repository id")
                : (await resolveRepository(context, repositoryReference)).id
            : undefined;
        const summary = await context.client.get<ActivitySummaryResponse>("/activity/summary", {
            range: range as DashboardRange | undefined,
            repository: repositoryId,
        });
        if (context.mode === "table") {
            context.write(renderOne("table", { range: summary.range, ...summary.stats }));
        } else {
            context.write(renderOne(context.mode, summary));
        }
        return;
    }

    if (!reference) {
        throw new UsageError(`proval activity ${verb} needs an activity id`);
    }
    const id = parsePositiveInteger(reference, "activity id");

    if (verb === "show") {
        context.write(renderOne(context.mode, await context.client.get<ActivityResponse>(`/activity/${id}`)));
        return;
    }

    if (verb === "status") {
        const status = await context.client.get<ActivityStatusResponse>(`/activity/${id}/status`);
        context.write(renderOne(context.mode, status));
        return;
    }

    if (verb === "artifact") {
        const artifactList = await context.client.get<ArtifactResponse[]>(`/activity/${id}/artifact`);
        const name = flagString(context.flagMap, "name");
        if (!name) {
            context.write(render(context.mode, artifactList, artifactColumnList));
            return;
        }
        const found = artifactList.find((artifact) => artifact.name === name);
        if (!found) {
            throw new UsageError(`no artifact named ${name} for activity ${id}`);
        }
        if (context.mode === "table") {
            context.write(found.body);
        } else {
            context.write(renderOne(context.mode, found));
        }
        return;
    }

    if (verb === "log") {
        if (!flagBoolean(context.flagMap, "follow")) {
            const log = await context.client.get<ActivityLogResponse>(`/activity/${id}/log`);
            context.write(JSON.stringify(log, null, context.mode === "agent" ? 0 : 2));
            return;
        }
        if (flagBoolean(context.flagMap, "json")) {
            throw new UsageError("--follow cannot be combined with --json");
        }
        let index = 0;
        for (;;) {
            const log = await context.client.get<ActivityLogResponse>(`/activity/${id}/log`, { from: index });
            for (const entry of log.entryList) {
                context.write(JSON.stringify(entry));
            }
            index += log.entryList.length;
            if (log.status !== "queued" && log.status !== "started") {
                return;
            }
            await wait(2000);
        }
    }

    if (verb === "cancel") {
        const activity = await context.client.get<ActivityRow>(`/activity/${id}`);
        // Cancelling throws away tokens that have already been paid for, and
        // the amount is rarely small, so say it and require the confirmation.
        if (activity.status === "started" && !flagBoolean(context.flagMap, "yes")) {
            throw new UsageError(
                `activity ${id} is still running and has spent ${formatValue(activity.inputToken)} input token. ` +
                    "Cancelling discards that work. Pass --yes to confirm.",
            );
        }
        await context.client.post(`/activity/${id}/cancel`);
        context.write(renderOne(context.mode, { id, status: "canceled" }));
        return;
    }

    if (verb === "retry") {
        const modelProviderText = flagString(context.flagMap, "model-provider");
        const modelNameRaw = flagString(context.flagMap, "model-name");
        const reasoningEffortRaw = flagString(context.flagMap, "reasoning-effort");
        const deleteComment = flagBoolean(context.flagMap, "delete-comment");
        if ((modelProviderText === undefined) !== (modelNameRaw === undefined)) {
            throw new UsageError("--model-provider and --model-name must be provided together");
        }
        if (reasoningEffortRaw !== undefined && modelProviderText === undefined) {
            throw new UsageError("--reasoning-effort requires --model-provider and --model-name");
        }
        let model: ActivityRetryInput["model"];
        if (modelProviderText !== undefined && modelNameRaw !== undefined) {
            const modelProviderId = parsePositiveInteger(modelProviderText, "model provider id");
            const modelName = modelNameRaw.trim();
            if (!modelName) {
                throw new UsageError("--model-name cannot be empty");
            }
            model = { modelProviderId, modelName, reasoningEffort: reasoningEffortRaw?.trim() || null };
        }
        if (deleteComment) {
            requireConfirmation(
                context.flagMap,
                `Delete the comments posted by activity ${id} before retrying? This cannot be undone. Pass --yes to confirm.`,
            );
        }
        const body: ActivityRetryInput = {};
        if (model) body.model = model;
        if (deleteComment) body.deleteComment = true;
        await context.client.post(`/activity/${id}/retry`, Object.keys(body).length > 0 ? body : undefined);
        context.write(renderOne(context.mode, { id, status: "retried" }));
        return;
    }

    throw new UsageError(`unknown command: activity ${verb}`);
}
