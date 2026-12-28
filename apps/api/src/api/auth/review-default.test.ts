import { describe, expect, it } from "bun:test";
import { resolveEffectiveReviewConfig } from "./auth.service.js";

describe("resolveEffectiveReviewConfig", () => {
    it("inherits global language when repository language is empty and falls back to English", () => {
        expect(
            resolveEffectiveReviewConfig(
                { language: "", userPrompt: null },
                { defaultLanguage: "Portuguese (Brazil)", defaultUserPrompt: null },
            ),
        ).toEqual({ language: "Portuguese (Brazil)", userPrompt: null });

        expect(
            resolveEffectiveReviewConfig(
                { language: "   ", userPrompt: null },
                { defaultLanguage: null, defaultUserPrompt: null },
            ),
        ).toEqual({ language: "English", userPrompt: null });
    });

    it("lets repository language override the global default", () => {
        expect(
            resolveEffectiveReviewConfig(
                { language: "Spanish", userPrompt: null },
                { defaultLanguage: "Portuguese (Brazil)", defaultUserPrompt: null },
            ),
        ).toEqual({ language: "Spanish", userPrompt: null });
    });

    it("uses global prompt alone when repository prompt is empty and appends repository prompt otherwise", () => {
        expect(
            resolveEffectiveReviewConfig(
                { language: "", userPrompt: null },
                { defaultLanguage: "Portuguese (Brazil)", defaultUserPrompt: "Global rule." },
            ),
        ).toEqual({ language: "Portuguese (Brazil)", userPrompt: "Global rule." });

        expect(
            resolveEffectiveReviewConfig(
                { language: "", userPrompt: "Repo specific rule." },
                { defaultLanguage: "Portuguese (Brazil)", defaultUserPrompt: "Global rule." },
            ),
        ).toEqual({ language: "Portuguese (Brazil)", userPrompt: "Global rule.\n\nRepo specific rule." });
    });
});
