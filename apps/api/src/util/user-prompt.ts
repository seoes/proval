import { USER_PROMPT_MAX_LENGTH } from "@proval/types";

export function generateUserPrompt(header: string, body: string | null) {
    const trimmedBody = body?.trim();
    if (!trimmedBody) {
        return null;
    }
    return `${header}\n\n${trimmedBody}`;
}

export function normalizeUserPrompt(userPrompt: unknown): string | null {
    if (userPrompt == null) {
        return null;
    }
    if (typeof userPrompt !== "string") {
        throw new Error("Custom instructions must be a string");
    }
    const trimmed = userPrompt.trim();
    if (!trimmed) {
        return null;
    }
    if (trimmed.length > USER_PROMPT_MAX_LENGTH) {
        throw new Error(`Custom instructions must be at most ${USER_PROMPT_MAX_LENGTH} characters`);
    }
    return trimmed;
}
