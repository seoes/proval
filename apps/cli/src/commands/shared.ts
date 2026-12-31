import { readFile } from "node:fs/promises";
import { flagBoolean, flagString } from "../args.js";
import type { ApiClient } from "../client.js";
import type { OutputMode } from "../output.js";

export { flagBoolean, flagString };

export interface CommandContext {
    client: ApiClient;
    mode: OutputMode;
    flagMap: Record<string, string | boolean>;
    /** The command path with the noun removed, so ["list"] for "repo list". */
    argumentList: string[];
    write: (line: string) => void;
}

/** A mistake the user can fix by reading the message. Never a stack trace. */
export class UsageError extends Error {}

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

/** Reads a secret from stdin or a file, never from an argument that lands in shell history. */
export async function readSecret(flagMap: Record<string, string | boolean>): Promise<string> {
    const hasStdin = flagBoolean(flagMap, "secret-stdin");
    const hasFile = flagMap["secret-file"] !== undefined;
    if (hasStdin === hasFile) {
        throw new UsageError("Pass exactly one of --secret-stdin or --secret-file <path>.");
    }
    let raw: string;
    if (hasStdin) {
        raw = await Bun.stdin.text();
    } else {
        const filePath = flagString(flagMap, "secret-file");
        if (!filePath) {
            throw new UsageError("--secret-file needs a path.");
        }
        raw = await readFile(filePath, "utf8");
    }
    const value = raw.replace(/\r?\n$/, "");
    if (value.trim().length === 0) {
        throw new UsageError("The secret is empty.");
    }
    return value;
}
