import { describe, expect, it } from "bun:test";
import { USER_PROMPT_MAX_LENGTH } from "@proval/types";
import { generateUserPrompt, normalizeUserPrompt } from "./user-prompt.js";

describe("generateUserPrompt", () => {
    it("returns null when body is empty or whitespace", () => {
        expect(generateUserPrompt("header", null)).toBe(null);
        expect(generateUserPrompt("header", "")).toBe(null);
        expect(generateUserPrompt("header", "   ")).toBe(null);
    });

    it("joins header and trimmed body", () => {
        expect(generateUserPrompt("header", "  hello  ")).toBe("header\n\nhello");
    });
});

describe("normalizeUserPrompt", () => {
    it("trims surrounding whitespace", () => {
        expect(normalizeUserPrompt("  keep this  ")).toBe("keep this");
    });

    it("returns null for empty or whitespace only strings", () => {
        expect(normalizeUserPrompt("")).toBe(null);
        expect(normalizeUserPrompt("   ")).toBe(null);
    });

    it("returns null for null and undefined", () => {
        expect(normalizeUserPrompt(null)).toBe(null);
        expect(normalizeUserPrompt(undefined)).toBe(null);
    });

    it("accepts a string at the max length", () => {
        const value = "a".repeat(USER_PROMPT_MAX_LENGTH);
        expect(normalizeUserPrompt(value)).toBe(value);
    });

    it("rejects a string over the max length", () => {
        expect(() => normalizeUserPrompt("a".repeat(USER_PROMPT_MAX_LENGTH + 1))).toThrow(
            `Custom instructions must be at most ${USER_PROMPT_MAX_LENGTH} characters`,
        );
    });

    it("rejects non-string values", () => {
        expect(() => normalizeUserPrompt(42)).toThrow("Custom instructions must be a string");
    });
});
