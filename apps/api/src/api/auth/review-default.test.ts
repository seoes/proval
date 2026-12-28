import { describe, expect, it } from "bun:test";
import { resolveEffectiveReviewConfig } from "./auth.service.js";

describe("resolveEffectiveReviewConfig", () => {
    it("inherits global language when repository language is empty and falls back to English", () => {
        expect(
            resolveEffectiveReviewConfig(
                { language: "", userPrompt: null },
                { defaultLanguage: "Portuguese (Brazil)", userPrompt: null },
            ),
        ).toEqual({ language: "Portuguese (Brazil)", userPrompt: null });

        expect(
            resolveEffectiveReviewConfig(
                { language: "   ", userPrompt: null },
                { defaultLanguage: null, userPrompt: null },
            ),
        ).toEqual({ language: "English", userPrompt: null });
    });

    it("lets repository language override the global default", () => {
        expect(
            resolveEffectiveReviewConfig(
                { language: "Spanish", userPrompt: null },
                { defaultLanguage: "Portuguese (Brazil)", userPrompt: null },
            ),
        ).toEqual({ language: "Spanish", userPrompt: null });
    });

    it("uses instance and repository instructions with upstream headings", () => {
        expect(
            resolveEffectiveReviewConfig(
                { language: "", userPrompt: null },
                { defaultLanguage: "Portuguese (Brazil)", userPrompt: "Global rule." },
            ),
        ).toEqual({ language: "Portuguese (Brazil)", userPrompt: "## Instance instructions\n\nGlobal rule." });

        expect(
            resolveEffectiveReviewConfig(
                { language: "", userPrompt: "Repo specific rule." },
                { defaultLanguage: "Portuguese (Brazil)", userPrompt: "Global rule." },
            ),
        ).toEqual({
            language: "Portuguese (Brazil)",
            userPrompt: "## Instance instructions\n\nGlobal rule.\n\n## Repository instructions\n\nRepo specific rule.",
        });

        expect(
            resolveEffectiveReviewConfig(
                { language: "", userPrompt: "Repo only." },
                { defaultLanguage: null, userPrompt: null },
            ),
        ).toEqual({
            language: "English",
            userPrompt: "## Repository instructions\n\nRepo only.",
        });
    });
});
