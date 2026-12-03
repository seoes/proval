import { describe, expect, it } from "bun:test";
import { isBotMentioned, isReviewRequested, shouldSkipReplyWithoutMention } from "./mention.js";

const provalAliasList = ["proval"];

describe("shouldSkipReplyWithoutMention", () => {
    it("skips when mention only is on and bot was not mentioned", () => {
        expect(shouldSkipReplyWithoutMention(true, false)).toBe(true);
    });

    it("does not skip when mention only is off", () => {
        expect(shouldSkipReplyWithoutMention(false, false)).toBe(false);
    });

    it("does not skip when bot was mentioned", () => {
        expect(shouldSkipReplyWithoutMention(true, true)).toBe(false);
    });
});

describe("isBotMentioned", () => {
    it("matches case insensitive mention", () => {
        expect(isBotMentioned("@Proval", provalAliasList)).toBe(true);
        expect(isBotMentioned("@proval", provalAliasList)).toBe(true);
    });

    it("matches mention in prose", () => {
        expect(isBotMentioned("hey @proval please", provalAliasList)).toBe(true);
    });

    it("matches mention at start and after punctuation", () => {
        expect(isBotMentioned("@proval", provalAliasList)).toBe(true);
        expect(isBotMentioned("(@proval)", provalAliasList)).toBe(true);
    });

    it("matches GitHub bot suffix when alias is short name", () => {
        expect(isBotMentioned("@proval[bot]", provalAliasList)).toBe(true);
    });

    it("matches when alias includes bot suffix", () => {
        expect(isBotMentioned("@acme-proval[bot]", ["acme-proval[bot]"])).toBe(true);
    });

    it("rejects email addresses", () => {
        expect(isBotMentioned("dev@proval.com", provalAliasList)).toBe(false);
    });

    it("rejects longer usernames with shared prefix", () => {
        expect(isBotMentioned("@proval-helper", provalAliasList)).toBe(false);
        expect(isBotMentioned("@provalbot", provalAliasList)).toBe(false);
    });

    it("ignores mentions inside fenced code", () => {
        expect(isBotMentioned("```\n@proval\n```", provalAliasList)).toBe(false);
    });

    it("ignores mentions inside inline code", () => {
        expect(isBotMentioned("use `@proval` here", provalAliasList)).toBe(false);
    });

    it("returns false for empty alias list", () => {
        expect(isBotMentioned("@proval", [])).toBe(false);
        expect(isBotMentioned("@proval", ["", "  "])).toBe(false);
    });
});

describe("isReviewRequested", () => {
    const githubAliasList = ["proval[bot]", "proval"];

    it("matches the trigger word with any alias", () => {
        expect(isReviewRequested("@proval review", githubAliasList)).toBe(true);
        expect(isReviewRequested("@proval[bot] review", githubAliasList)).toBe(true);
    });

    it("ignores case and surrounding whitespace", () => {
        expect(isReviewRequested("@Proval REVIEW", provalAliasList)).toBe(true);
        expect(isReviewRequested("  @proval   review\n", provalAliasList)).toBe(true);
    });

    it("rejects comments that only contain the trigger word", () => {
        expect(isReviewRequested("@proval review this function", provalAliasList)).toBe(false);
        expect(isReviewRequested("please @proval review", provalAliasList)).toBe(false);
        expect(isReviewRequested("@proval reviewed", provalAliasList)).toBe(false);
    });

    it("rejects other bots and empty alias list", () => {
        expect(isReviewRequested("@provalbot review", provalAliasList)).toBe(false);
        expect(isReviewRequested("@proval review", ["", "  "])).toBe(false);
    });
});
