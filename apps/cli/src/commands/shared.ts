import { readFile } from "node:fs/promises";
import { flagBoolean, flagString, UsageError } from "../args.js";
import type { ApiClient } from "../client.js";
import type { OutputMode } from "../output.js";

export { flagBoolean, flagString, UsageError };

export interface CommandContext {
    client: ApiClient;
    mode: OutputMode;
    flagMap: Record<string, string | boolean>;
    /** The command path with the noun removed, so ["list"] for "repo list". */
    argumentList: string[];
    write: (line: string) => void;
}

/** Rejects trailing text that parseInt would silently accept, such as "7abc". */
export function parsePositiveInteger(raw: string, label = "id"): number {
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
        throw new UsageError(`expected a positive ${label}, got ${raw}`);
    }
    return Number(raw);
}

export function requireConfirmation(
    flagMap: Record<string, string | boolean>,
    message = "This action is destructive. Pass --yes to confirm.",
): void {
    if (!flagBoolean(flagMap, "yes")) {
        throw new UsageError(message);
    }
}

/** A bad path is a mistake in the flag, so it is a usage error rather than a failed request. */
export async function readFlagFile(flagMap: Record<string, string | boolean>, name: string): Promise<string> {
    const path = flagString(flagMap, name);
    if (!path) {
        throw new UsageError(`--${name} needs a path.`);
    }
    try {
        return await readFile(path, "utf8");
    } catch (error) {
        throw new UsageError(`could not read --${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
}

/** Reads a secret from stdin or a file, never from an argument that lands in shell history. */
export async function readSecret(flagMap: Record<string, string | boolean>): Promise<string> {
    const hasStdin = flagBoolean(flagMap, "secret-stdin");
    const hasFile = flagMap["secret-file"] !== undefined;
    if (hasStdin === hasFile) {
        throw new UsageError("Pass exactly one of --secret-stdin or --secret-file <path>.");
    }
    const raw = hasStdin ? await Bun.stdin.text() : await readFlagFile(flagMap, "secret-file");
    const value = raw.replace(/\r?\n$/, "");
    if (value.trim().length === 0) {
        throw new UsageError("The secret is empty.");
    }
    return value;
}
