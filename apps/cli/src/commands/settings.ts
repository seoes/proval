import { readFile } from "node:fs/promises";
import { USER_PROMPT_MAX_LENGTH } from "@proval/types";
import type { InstanceSettingResponse, InstanceSettingUpdateInput } from "@proval/types";
import { renderOne } from "../output.js";
import { flagString, requireConfirmation, type CommandContext, UsageError } from "./shared.js";

const settableFieldList = [
    "isAuthEnabled",
    "isRegistrationEnabled",
    "isRerunInterruptedActivity",
    "isWaitForRunningActivityOnShutdown",
] as const;

export async function runSettingsCommand(context: CommandContext): Promise<void> {
    const [verb, field, value] = context.argumentList;

    if (!verb || verb === "get") {
        context.write(renderOne(context.mode, await context.client.get<InstanceSettingResponse>("/settings")));
        return;
    }

    if (verb === "prompt") {
        const action = field;
        if (!action || action === "get") {
            const settings = await context.client.get<InstanceSettingResponse>("/settings");
            context.write(renderOne(context.mode, { userPrompt: settings.userPrompt }));
            return;
        }
        if (action === "set") {
            const filePath = flagString(context.flagMap, "file");
            if (!filePath) {
                throw new UsageError("proval settings prompt set --file <path>");
            }
            const userPrompt = (await readFile(filePath, "utf8")).trim();
            if (userPrompt.length > USER_PROMPT_MAX_LENGTH) {
                throw new UsageError(`Custom instructions must be at most ${USER_PROMPT_MAX_LENGTH} characters`);
            }
            const updated = await context.client.put<InstanceSettingResponse>("/settings/user-prompt", {
                userPrompt,
            });
            context.write(renderOne(context.mode, { userPrompt: updated.userPrompt }));
            return;
        }
        if (action === "clear") {
            requireConfirmation(context.flagMap, "Clear the instance prompt? Pass --yes to confirm.");
            const updated = await context.client.put<InstanceSettingResponse>("/settings/user-prompt", {
                userPrompt: null,
            });
            context.write(renderOne(context.mode, { userPrompt: updated.userPrompt }));
            return;
        }
        throw new UsageError("proval settings prompt get | set --file <path> | clear --yes");
    }

    if (verb === "set") {
        if (!field || value === undefined) {
            throw new UsageError(`proval settings set <${settableFieldList.join("|")}> <true|false>`);
        }
        if (!settableFieldList.includes(field as (typeof settableFieldList)[number])) {
            throw new UsageError(`cannot set ${field}. Settable: ${settableFieldList.join(", ")}`);
        }
        if (value !== "true" && value !== "false") {
            throw new UsageError(`expected true or false, got ${value}`);
        }
        const current = await context.client.get<InstanceSettingResponse>("/settings");
        const next: InstanceSettingUpdateInput = {
            isAuthEnabled: current.isAuthEnabled,
            isRegistrationEnabled: current.isRegistrationEnabled,
            isRerunInterruptedActivity: current.isRerunInterruptedActivity,
            isWaitForRunningActivityOnShutdown: current.isWaitForRunningActivityOnShutdown,
        };
        next[field as (typeof settableFieldList)[number]] = value === "true";
        const updated = await context.client.put<InstanceSettingResponse>("/settings", next);
        context.write(renderOne(context.mode, updated));
        return;
    }

    throw new UsageError(`unknown command: settings ${verb}`);
}
