import { describe, expect, it } from "bun:test";
import type { GitComment, GitProvider } from "../../../git-provider/types.js";
import { postPullRequestCommentTool } from "./post-pull-request-comment.js";

function createProvider(postedBodyList: string[]): GitProvider {
    return {
        createPullRequestComment: async (_prIid: number, body: string) => {
            postedBodyList.push(body);
            return {
                id: -1,
                body,
                author: "bot",
                createdAt: "2026-01-01T00:00:00.000Z",
            } satisfies GitComment;
        },
        takeFlushedInlineCommentList: () => [],
        addEmoji: async () => {},
    } as unknown as GitProvider;
}

describe("postPullRequestCommentTool", () => {
    it("reminds once when Main Issues exist and no inline comment was posted yet", async () => {
        const postedBodyList: string[] = [];
        const provider = createProvider(postedBodyList);
        let inlineCount = 0;

        const tool = postPullRequestCommentTool(provider, 37, "Portuguese", 1, true, {
            hasMainIssueCandidate: true,
            getInlineCount: () => inlineCount,
        });

        await expect(tool.execute({ body: "Summary", isGood: false })).rejects.toThrow(
            "create_single_line_comment or create_multi_line_comment",
        );
        expect(postedBodyList).toHaveLength(0);

        // Second call proceeds even if inlineCount is still 0 so loops cannot stall.
        const result = await tool.execute({ body: "Summary", isGood: false });
        expect(result).toMatchObject({ id: -1, body: "Summary" });
        expect(postedBodyList).toEqual(["Summary"]);
    });

    it("succeeds on the first call when an inline comment was already posted", async () => {
        const postedBodyList: string[] = [];
        const provider = createProvider(postedBodyList);
        const tool = postPullRequestCommentTool(provider, 37, "Portuguese", 1, true, {
            hasMainIssueCandidate: true,
            getInlineCount: () => 1,
        });

        const result = await tool.execute({ body: "Summary", isGood: false });
        expect(result).toMatchObject({ id: -1 });
        expect(postedBodyList).toEqual(["Summary"]);
    });

    it("succeeds on the first call when there are no Main Issue candidates", async () => {
        const postedBodyList: string[] = [];
        const provider = createProvider(postedBodyList);
        const tool = postPullRequestCommentTool(provider, 37, "Portuguese", 1, true, {
            hasMainIssueCandidate: false,
            getInlineCount: () => 0,
        });

        const result = await tool.execute({ body: "Summary", isGood: true });
        expect(result).toMatchObject({ id: -1 });
        expect(postedBodyList).toEqual(["Summary"]);
    });
});
