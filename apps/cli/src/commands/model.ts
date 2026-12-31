import type { ModelProviderModelListResponse, ModelProviderResponse } from "@proval/types";
import { render, renderOne, type Column } from "../output.js";
import {
    flagString,
    parsePositiveInteger,
    readSecret,
    requireConfirmation,
    type CommandContext,
    UsageError,
} from "./shared.js";

const columnList: Column<ModelProviderResponse>[] = [
    { header: "id", value: (r) => String(r.id), numeric: true },
    { header: "label", value: (r) => r.label },
    { header: "provider", value: (r) => r.provider },
    { header: "baseUrl", value: (r) => r.baseUrl },
    { header: "timeout", value: (r) => String(r.timeoutSecond), numeric: true },
];

const modelColumnList: Column<ModelProviderModelListResponse["models"][number]>[] = [
    { header: "id", value: (r) => r.id },
];

function parseProvider(raw: string): string {
    if (raw !== "openai" && raw !== "openai_responses" && raw !== "anthropic") {
        throw new UsageError("provider must be openai, openai_responses or anthropic");
    }
    return raw;
}

function parseIntegerRange(raw: string, label: string, min: number, max?: number): number {
    if (!/^\d+$/.test(raw)) {
        throw new UsageError(`${label} must be an integer`);
    }
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < min || (max !== undefined && value > max)) {
        throw new UsageError(
            max !== undefined ? `${label} must be between ${min} and ${max}` : `${label} must be at least ${min}`,
        );
    }
    return value;
}

function parseNullablePositive(raw: string, label: string): number | null {
    if (raw === "none") return null;
    return parseIntegerRange(raw, label, 1);
}

function parseNullablePercent(raw: string, label: string): number | null {
    if (raw === "none") return null;
    return parseIntegerRange(raw, label, 1, 100);
}

const settableFieldMap: Record<string, (raw: string) => unknown> = {
    provider: parseProvider,
    label: (raw) => raw,
    baseUrl: (raw) => raw,
    timeoutSecond: (raw) => parseIntegerRange(raw, "timeoutSecond", 10, 7200),
    requestConcurrency: (raw) => parseNullablePositive(raw, "requestConcurrency"),
    activityConcurrency: (raw) => parseNullablePositive(raw, "activityConcurrency"),
    reviewUnitCap: (raw) => parseNullablePositive(raw, "reviewUnitCap"),
    earlyLimitFiveHourPercent: (raw) => parseNullablePercent(raw, "earlyLimitFiveHourPercent"),
    earlyLimitWeeklyPercent: (raw) => parseNullablePercent(raw, "earlyLimitWeeklyPercent"),
    earlyLimitMonthlyPercent: (raw) => parseNullablePercent(raw, "earlyLimitMonthlyPercent"),
};

export async function runModelCommand(context: CommandContext): Promise<void> {
    const [verb, reference, field, value] = context.argumentList;

    if (!verb || verb === "list") {
        const list = await context.client.get<ModelProviderResponse[]>("/model-provider");
        context.write(render(context.mode, list, columnList));
        return;
    }

    if (verb === "add") {
        const providerText = flagString(context.flagMap, "provider");
        const label = flagString(context.flagMap, "label");
        const baseUrl = flagString(context.flagMap, "base-url");
        if (!providerText || !label || !baseUrl) {
            throw new UsageError(
                "proval model add --provider <openai|openai_responses|anthropic> --label <text> --base-url <url> (--secret-stdin|--secret-file <path>)",
            );
        }
        const provider = parseProvider(providerText);
        const apiKey = await readSecret(context.flagMap);
        const created = await context.client.post<ModelProviderResponse>("/model-provider", {
            provider,
            label,
            baseUrl,
            apiKey,
        });
        context.write(renderOne(context.mode, created));
        return;
    }

    if (verb === "check") {
        const providerText = flagString(context.flagMap, "provider");
        const baseUrl = flagString(context.flagMap, "base-url");
        const modelName = flagString(context.flagMap, "model-name")?.trim();
        if (!providerText || !baseUrl || !modelName) {
            throw new UsageError(
                "proval model check --provider <openai|openai_responses|anthropic> --base-url <url> --model-name <name> (--secret-stdin|--secret-file <path>)",
            );
        }
        const provider = parseProvider(providerText);
        const apiKey = await readSecret(context.flagMap);
        const response = await context.client.post<{ success: boolean; message: string }>("/model-provider/verify", {
            provider,
            baseUrl,
            modelName,
            apiKey,
        });
        context.write(renderOne(context.mode, response));
        return;
    }

    if (verb === "catalog") {
        if (!reference) {
            throw new UsageError("proval model catalog <modelId>");
        }
        const model = await context.client.get<Record<string, unknown>>("/catalog/model", { id: reference });
        if (context.mode !== "table") {
            context.write(renderOne(context.mode, model));
            return;
        }
        const tableRow: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(model)) {
            if (value !== null && typeof value === "object" && !Array.isArray(value)) {
                for (const [nestedKey, nestedValue] of Object.entries(value as Record<string, unknown>)) {
                    tableRow[`${key}.${nestedKey}`] = nestedValue;
                }
            } else {
                tableRow[key] = value;
            }
        }
        context.write(renderOne("table", tableRow));
        return;
    }

    if (!reference) {
        throw new UsageError(`proval model ${verb} needs a model provider id`);
    }
    const id = parsePositiveInteger(reference, "model provider id");

    if (verb === "show") {
        context.write(
            renderOne(context.mode, await context.client.get<ModelProviderResponse>(`/model-provider/${id}`)),
        );
        return;
    }

    if (verb === "available") {
        const response = await context.client.get<ModelProviderModelListResponse>(`/model-provider/${id}/model`);
        if (response.source === "unavailable") {
            process.stderr.write("The model list is unavailable from this provider.\n");
        }
        context.write(render(context.mode, response.models, modelColumnList));
        return;
    }

    if (verb === "set") {
        if (!field || value === undefined) {
            throw new UsageError("proval model set <id> <field> <value>");
        }
        const parse = settableFieldMap[field];
        if (!parse) {
            throw new UsageError(`cannot set ${field}. Settable: ${Object.keys(settableFieldMap).sort().join(", ")}`);
        }
        const updated = await context.client.put<ModelProviderResponse>(`/model-provider/${id}`, {
            [field]: parse(value),
        });
        context.write(
            renderOne(context.mode, {
                id: updated.id,
                [field]: (updated as Record<string, unknown>)[field],
            }),
        );
        return;
    }

    if (verb === "api-key") {
        const apiKey = await readSecret(context.flagMap);
        const response = await context.client.patch<{ message: string }>(`/model-provider/${id}/api-key`, {
            value: apiKey,
        });
        context.write(renderOne(context.mode, response));
        return;
    }

    if (verb === "verify") {
        const modelName = flagString(context.flagMap, "model-name")?.trim();
        if (!modelName) {
            throw new UsageError("proval model verify <id> --model-name <name>");
        }
        const response = await context.client.post<{ success: boolean; message: string }>(
            `/model-provider/${id}/verify`,
            { modelName },
        );
        context.write(renderOne(context.mode, response));
        return;
    }

    if (verb === "reset-limit") {
        const response = await context.client.post<{ message: string }>(`/model-provider/${id}/rate-limit/reset`);
        context.write(renderOne(context.mode, response));
        return;
    }

    if (verb === "delete") {
        requireConfirmation(context.flagMap, `Delete model provider ${id}? Pass --yes to confirm.`);
        const response = await context.client.delete<{ message: string }>(`/model-provider/${id}`);
        context.write(renderOne(context.mode, response));
        return;
    }

    throw new UsageError(`unknown command: model ${verb}`);
}
