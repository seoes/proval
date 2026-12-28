import { createHash } from "node:crypto";
import { describe, expect, it } from "bun:test";
import {
    KNOWLEDGE_CHUNK_CODE_HARD_CAP,
    KNOWLEDGE_CHUNK_MAX_CHAR,
    KNOWLEDGE_CHUNK_MIN_MERGE_CHAR,
    chunkMarkdownNote,
    computeChunkContentHash,
} from "./chunker.js";

function makeParagraph(prefix: string, minLength: number): string {
    const unit = `${prefix} detailed documentation sentence for retrieval checks. `;
    return unit.repeat(Math.ceil(minLength / unit.length)).trim();
}

describe("knowledge markdown chunker", () => {
    it("splits markdown by ATX headings and tracks headingPath breadcrumb stack", () => {
        const content = [
            "# Parent",
            "",
            makeParagraph("parent", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR + 40),
            "",
            "## Child",
            "",
            makeParagraph("child", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR + 40),
            "",
            "### Leaf",
            "",
            makeParagraph("leaf", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR + 40),
            "",
            "#### Deep",
            "",
            makeParagraph("deep", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR + 40),
            "",
            "## Sibling",
            "",
            makeParagraph("sibling", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR + 40),
            "",
            "# Second Root",
            "",
            makeParagraph("root2", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR + 40),
        ].join("\n");

        const chunkList = chunkMarkdownNote("architecture/guide.md", "Guide", content);

        expect(chunkList.map((chunk) => chunk.headingPath)).toEqual([
            "Parent",
            "Parent > Child",
            "Parent > Child > Leaf",
            "Parent > Child > Leaf > Deep",
            "Parent > Sibling",
            "Second Root",
        ]);
        expect(chunkList.map((chunk) => chunk.chunkIndex)).toEqual([0, 1, 2, 3, 4, 5]);
        expect(chunkList[2].content).toContain("### Leaf");
        expect(chunkList[4].content).toContain("## Sibling");
        expect(chunkList[5].content).toContain("# Second Root");
    });

    it("never splits inside backtick or tilde fenced code blocks containing hash comments", () => {
        const content = [
            "# Deployment",
            "",
            "```bash",
            "# comment inside bash fence",
            "## another bash comment",
            "echo deploying",
            "```",
            "",
            "~~~yaml",
            "# comment inside tilde fence",
            "### nested comment",
            "enabled: true",
            "~~~",
            "",
            "````markdown",
            "```bash",
            "# inner fence comment",
            "```",
            "````",
            "",
            makeParagraph("deploy", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR),
        ].join("\n");

        const chunkList = chunkMarkdownNote("ops/deploy.md", "Deployment", content);

        expect(chunkList).toHaveLength(1);
        expect(chunkList[0].headingPath).toBe("Deployment");
        expect(chunkList[0].content).toContain("# comment inside bash fence");
        expect(chunkList[0].content).toContain("# comment inside tilde fence");
        expect(chunkList[0].content).toContain("# inner fence comment");
        expect(chunkList[0].content).toContain("```bash");
        expect(chunkList[0].content).toContain("~~~yaml");
        expect(chunkList[0].content).toContain("````markdown");
    });

    it("merges tiny sections under 250 chars with adjacent sibling or parent section", () => {
        const content = [
            "# Service",
            "",
            "Short parent header note.",
            "",
            "## Configuration",
            "",
            makeParagraph("config", 320),
            "",
            "## Notes",
            "",
            "Tiny trailing sibling note.",
            "",
            "# Operations",
            "",
            "## Runbook",
            "",
            makeParagraph("runbook", 320),
        ].join("\n");

        const chunkList = chunkMarkdownNote("service/overview.md", "Service", content);

        expect(chunkList.every((chunk) => chunk.content.length >= KNOWLEDGE_CHUNK_MIN_MERGE_CHAR)).toBe(true);
        expect(chunkList.every((chunk) => chunk.content.length <= KNOWLEDGE_CHUNK_MAX_CHAR)).toBe(true);
        expect(chunkList).toHaveLength(2);
        expect(chunkList[0].headingPath).toBe("Service > Configuration");
        expect(chunkList[0].content).toContain("Short parent header note.");
        expect(chunkList[0].content).toContain("Tiny trailing sibling note.");
        expect(chunkList[1].headingPath).toBe("Operations > Runbook");
        expect(chunkList[1].content).toContain("# Operations");
        expect(chunkList[1].content).toContain("## Runbook");
    });

    it("splits oversized sections over 2200 chars on blank line paragraph boundaries while keeping intact code blocks up to 4000 chars", () => {
        const paragraphList = [
            makeParagraph("alpha", 750),
            makeParagraph("beta", 750),
            makeParagraph("gamma", 750),
            makeParagraph("delta", 750),
        ];
        const codeBodyLine = "const sampleLine = 'example value for chunking verification';\n";
        const codeBody = codeBodyLine.repeat(Math.ceil(2980 / codeBodyLine.length)).slice(0, 2980);
        const codeBlock = `\`\`\`ts\n${codeBody}\n\`\`\``;
        expect(codeBlock.length).toBeGreaterThan(2900);
        expect(codeBlock.length).toBeLessThanOrEqual(KNOWLEDGE_CHUNK_CODE_HARD_CAP);

        const content = [
            "# Large Section",
            "",
            ...paragraphList.flatMap((paragraph) => [paragraph, ""]),
            codeBlock,
            "",
            makeParagraph("omega", 400),
        ].join("\n");

        const chunkList = chunkMarkdownNote("guides/large.md", "Large Guide", content);

        expect(chunkList.length).toBeGreaterThan(2);
        const codeChunk = chunkList.find((chunk) => chunk.content.includes("```ts"));
        expect(codeChunk).toBeDefined();
        expect(codeChunk?.content).toBe(codeBlock);

        const proseChunkList = chunkList.filter((chunk) => chunk !== codeChunk);
        expect(proseChunkList.every((chunk) => chunk.content.length <= KNOWLEDGE_CHUNK_MAX_CHAR)).toBe(true);
        expect(chunkList.every((chunk) => chunk.headingPath === "Large Section")).toBe(true);
        expect(chunkList.map((chunk) => chunk.chunkIndex)).toEqual(chunkList.map((_, index) => index));
    });

    it("handles empty, whitespace only, YAML frontmatter only, and headingless notes cleanly", () => {
        expect(chunkMarkdownNote("empty.md", "Empty", "")).toEqual([]);
        expect(chunkMarkdownNote("space.md", "Space", "   \n\t\r\n  ")).toEqual([]);
        expect(
            chunkMarkdownNote(
                "meta.md",
                "Meta",
                "---\ntitle: Only Metadata\ntags:\n  - docs\n---\n\n   ",
            ),
        ).toEqual([]);
        expect(
            chunkMarkdownNote("meta-no-newline.md", "Meta", "---\ntitle: End\n---"),
        ).toEqual([]);
        expect(
            chunkMarkdownNote("meta-empty.md", "Meta", "---\n---"),
        ).toEqual([]);

        const headingless = [
            "---",
            "owner: platform",
            "---",
            "",
            "Plain note body without any markdown heading.",
            "",
            "Second paragraph still headingless.",
        ].join("\n");

        const chunkList = chunkMarkdownNote("plain.md", "Plain", headingless);
        expect(chunkList).toHaveLength(1);
        expect(chunkList[0].chunkIndex).toBe(0);
        expect(chunkList[0].headingPath).toBe("");
        expect(chunkList[0].content).toBe(
            "Plain note body without any markdown heading.\n\nSecond paragraph still headingless.",
        );
        expect(chunkList[0].content).not.toContain("owner: platform");
    });

    it("splits code blocks exceeding 4000 chars on line boundaries", () => {
        const line = "export const item = 'long code block content line';\n";
        const body = line.repeat(90);
        const hugeCodeBlock = `\`\`\`ts\n${body}\`\`\``;
        expect(hugeCodeBlock.length).toBeGreaterThan(KNOWLEDGE_CHUNK_CODE_HARD_CAP);

        const content = `# Huge Code\n\n${hugeCodeBlock}`;
        const chunkList = chunkMarkdownNote("code/huge.md", "Huge Code", content);

        expect(chunkList.length).toBeGreaterThan(1);
        expect(chunkList.every((chunk) => chunk.content.length <= KNOWLEDGE_CHUNK_MAX_CHAR)).toBe(true);
        expect(chunkList.every((chunk) => chunk.headingPath === "Huge Code")).toBe(true);
    });

    it("computes deterministic contentHash from title, headingPath, and content", () => {
        const firstHash = computeChunkContentHash("Guide", "Parent > Child", "Body text");
        const sameHash = computeChunkContentHash("Guide", "Parent > Child", "Body text");
        const titleDiffHash = computeChunkContentHash("Other", "Parent > Child", "Body text");
        const pathDiffHash = computeChunkContentHash("Guide", "Parent > Leaf", "Body text");
        const bodyDiffHash = computeChunkContentHash("Guide", "Parent > Child", "Changed text");

        expect(firstHash).toBe(sameHash);
        expect(firstHash).toBe(
            createHash("sha256").update("Guide\nParent > Child\nBody text", "utf8").digest("hex"),
        );
        expect(firstHash).toHaveLength(64);
        expect(firstHash).not.toBe(titleDiffHash);
        expect(firstHash).not.toBe(pathDiffHash);
        expect(firstHash).not.toBe(bodyDiffHash);

        const sectionOne = `# First\n\n${makeParagraph("first", 320)}`;
        const sectionTwoOriginal = `# Second\n\n${makeParagraph("second", 320)}`;
        const sectionTwoUpdated = `# Second\n\n${makeParagraph("second-updated", 320)}`;

        const originalList = chunkMarkdownNote(
            "doc.md",
            "Doc",
            `${sectionOne}\n\n${sectionTwoOriginal}`,
        );
        const updatedList = chunkMarkdownNote(
            "doc.md",
            "Doc",
            `${sectionOne}\n\n${sectionTwoUpdated}`,
        );

        expect(originalList).toHaveLength(2);
        expect(updatedList).toHaveLength(2);
        expect(updatedList[0].contentHash).toBe(originalList[0].contentHash);
        expect(updatedList[1].contentHash).not.toBe(originalList[1].contentHash);
    });

    it("keeps tiny parent heading attached to its child when preceded by unrelated section", () => {
        const content = [
            "# Section One",
            "",
            makeParagraph("one", 320),
            "",
            "# Section Two",
            "",
            "## Detail",
            "",
            makeParagraph("detail", 320),
        ].join("\n");

        const chunkList = chunkMarkdownNote("sections.md", "Sections", content);

        expect(chunkList).toHaveLength(2);
        expect(chunkList[0].content).not.toContain("# Section Two");
        expect(chunkList[1].headingPath).toBe("Section Two > Detail");
        expect(chunkList[1].content).toContain("# Section Two");
        expect(chunkList[1].content).toContain("## Detail");
    });

    it("keeps h5 and h6 headings inside their enclosing h4 section", () => {
        const content = [
            "# Parent",
            "",
            makeParagraph("parent", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR + 40),
            "",
            "## Child",
            "",
            makeParagraph("child", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR + 40),
            "",
            "### Leaf",
            "",
            makeParagraph("leaf", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR + 40),
            "",
            "#### Deep",
            "",
            "##### Subdetail",
            "",
            "###### Tiny Note",
            "",
            makeParagraph("deep", KNOWLEDGE_CHUNK_MIN_MERGE_CHAR + 40),
        ].join("\n");

        const chunkList = chunkMarkdownNote("architecture/depth.md", "Depth", content);

        expect(chunkList.map((chunk) => chunk.headingPath)).toEqual([
            "Parent",
            "Parent > Child",
            "Parent > Child > Leaf",
            "Parent > Child > Leaf > Deep",
        ]);
        expect(chunkList[3].content).toContain("##### Subdetail");
        expect(chunkList[3].content).toContain("###### Tiny Note");
    });

    it("preserves blank lines inside fenced code blocks when splitting an oversized section", () => {
        const codeBlock = [
            "```python",
            "def first():",
            "    return 1",
            "",
            "def second():",
            "    return 2",
            "```",
        ].join("\n");

        const content = [
            "# Script",
            "",
            makeParagraph("intro", 1800),
            "",
            codeBlock,
            "",
            makeParagraph("outro", 800),
        ].join("\n");

        const chunkList = chunkMarkdownNote("script.md", "Script", content);
        const codeChunk = chunkList.find((chunk) => chunk.content.includes("```python"));
        expect(codeChunk).toBeDefined();
        expect(codeChunk?.content).toContain("def first():\n    return 1\n\ndef second():\n    return 2");
    });
});
