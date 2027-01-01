import type { OutputMode } from "./output.js";

/** A mistake the user can fix by reading the message. Never a stack trace. */
export class UsageError extends Error {}

export interface ParsedCommandLine {
    /** e.g. ["repo", "list"], already stripped of flags. */
    pathList: string[];
    flagMap: Record<string, string | boolean>;
    mode: OutputMode;
    help: boolean;
}

/**
 * A deliberately small parser. The commands here take a fixed shape, a noun, a
 * verb and a few flags, so a dependency would buy very little and every added
 * dependency is one more thing a maintainer has to accept.
 *
 * "--" ends flag parsing, so a value that looks like a flag can still be passed.
 * Only flags that take a value consume the next token. A switch such as --json
 * or --yes would otherwise swallow the following command or id.
 */
const valueFlagSet = new Set([
    "url",
    "token",
    "match",
    "status",
    "limit",
    "access",
    "repository",
    "model-provider",
    "model-name",
    "secret-file",
    "type",
    "repo",
    "from",
    "to",
    "page",
    "range",
    "name",
    "reasoning-effort",
    "provider",
    "label",
    "base-url",
    "config",
    "config-file",
    "file",
]);

export function parseCommandLine(argvList: string[]): ParsedCommandLine {
    const pathList: string[] = [];
    const flagMap: Record<string, string | boolean> = {};
    let literal = false;

    for (let index = 0; index < argvList.length; index++) {
        const argument = argvList[index];
        if (literal) {
            pathList.push(argument);
            continue;
        }
        if (argument === "--") {
            literal = true;
            continue;
        }
        if (argument.startsWith("--")) {
            const body = argument.slice(2);
            const equals = body.indexOf("=");
            const name = equals >= 0 ? body.slice(0, equals) : body;
            let value = equals >= 0 ? body.slice(equals + 1) : undefined;
            if (valueFlagSet.has(name)) {
                const next = argvList[index + 1];
                if (value === undefined && next !== undefined && !next.startsWith("-")) {
                    value = next;
                    index++;
                }
                // An ignored filter looks like a valid wider result. Only an empty reasoning effort has a meaning.
                if (value === undefined || (value.trim() === "" && name !== "reasoning-effort")) {
                    throw new UsageError(
                        `--${name} needs a value. Use --${name}=<value> when it starts with a hyphen.`,
                    );
                }
            }
            flagMap[name] = value ?? true;
            continue;
        }
        if (argument.startsWith("-") && argument.length > 1) {
            flagMap[argument.slice(1)] = true;
            continue;
        }
        pathList.push(argument);
    }

    const mode: OutputMode = flagMap.agent ? "agent" : flagMap.json ? "json" : "table";
    const help = Boolean(flagMap.help || flagMap.h || pathList[0] === "help");
    return { pathList, flagMap, mode, help };
}

export function flagString(flagMap: Record<string, string | boolean>, name: string): string | undefined {
    const value = flagMap[name];
    return typeof value === "string" ? value : undefined;
}

export function flagBoolean(flagMap: Record<string, string | boolean>, name: string): boolean {
    return flagMap[name] === true || flagMap[name] === "true";
}
