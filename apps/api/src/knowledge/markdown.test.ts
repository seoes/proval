import { describe, expect, it } from "bun:test";
import {
    computeContentHash,
    extractNoteTitle,
    extractRawWikiLinkList,
    matchesKnowledgePath,
    resolveWikiLinkPath,
} from "./markdown.js";

describe("knowledge markdown helpers", () => {
    it("computes deterministic sha256 content hashes", () => {
        const first = computeContentHash("hello");
        const second = computeContentHash("hello");
        const third = computeContentHash("world");
        expect(first).toBe(second);
        expect(first).not.toBe(third);
        expect(first).toHaveLength(64);
    });

    it("extracts title from first ATX heading outside code fences and falls back to filename", () => {
        const content = [
            "```md",
            "# Not a heading",
            "```",
            "",
            "# Envio de e-mail com anexo",
            "Body text",
        ].join("\n");
        expect(extractNoteTitle("project/envio-de-email.md", content)).toBe("Envio de e-mail com anexo");
        expect(extractNoteTitle("project/envio-de-email.md", "No heading here")).toBe("envio-de-email");
    });

    it("extracts deduplicated Obsidian wikilinks while ignoring code blocks and inline code", () => {
        const content = [
            "See [[../flows/validation|Validação]] and [[architecture/overview#detalhes]].",
            "Duplicate [[../flows/validation]].",
            "Inline `[[ignored-inline]]` should not match.",
            "```text",
            "[[ignored-fence]]",
            "```",
            "Empty [[|alias]] ignored.",
        ].join("\n");
        expect(extractRawWikiLinkList(content)).toEqual(["../flows/validation", "architecture/overview"]);
    });

    it("resolves relative, root-relative, short, and broken Obsidian wikilinks cleanly", () => {
        const availablePathSet = new Set([
            "00-index.md",
            "architecture/overview.md",
            "domains/licenses/licenses.md",
            "domains/licenses/flows/validation-and-release.md",
            "domains/licenses/reference/tokens.md",
        ]);

        expect(
            resolveWikiLinkPath(
                "domains/licenses/reference/tokens.md",
                "../flows/validation-and-release|Validação",
                availablePathSet,
            ),
        ).toBe("domains/licenses/flows/validation-and-release.md");

        expect(
            resolveWikiLinkPath("00-index.md", "architecture/overview", availablePathSet),
        ).toBe("architecture/overview.md");

        expect(resolveWikiLinkPath("00-index.md", "licenses", availablePathSet)).toBe(
            "domains/licenses/licenses.md",
        );

        expect(resolveWikiLinkPath("00-index.md", "does/not/exist", availablePathSet)).toBeNull();
        expect(resolveWikiLinkPath("00-index.md", "../../../../outside", availablePathSet)).toBeNull();
    });

    it("filters paths using includePathList, excludePathList, and extensionList", () => {
        const include = ["obsidian/", ".wiki/"];
        const exclude = [".git", ".obsidian", "node_modules", "img"];
        const ext = [".md"];

        expect(matchesKnowledgePath("obsidian/project/envio-de-email.md", include, exclude, ext)).toBe(true);
        expect(matchesKnowledgePath(".wiki/README.md", include, exclude, ext)).toBe(true);
        expect(matchesKnowledgePath("obsidian/.obsidian/workspace.json", include, exclude, ext)).toBe(false);
        expect(matchesKnowledgePath("obsidian/img/diagram.md", include, exclude, ext)).toBe(false);
        expect(matchesKnowledgePath("src/index.ts", include, exclude, ext)).toBe(false);
        expect(matchesKnowledgePath("docs/other.md", include, exclude, ext)).toBe(false);
        expect(matchesKnowledgePath("docs/other.md", ["."], exclude, ext)).toBe(true);
    });
});
