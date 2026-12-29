import { describe, expect, it, spyOn } from "bun:test";
import { ForgejoProvider } from "./forgejo.js";

const PAGE_SIZE = 30;
const COMMENT_COUNT = 60;
const REVIEW_PAGE_COUNT = 2;

function pageItems<T>(page: number, pageCount: number, build: (index: number) => T): T[] {
    if (page > pageCount) return [];
    return Array.from({ length: PAGE_SIZE }, (_, offset) => build((page - 1) * PAGE_SIZE + offset));
}

function commentItems(reviewId: number, prefix: string) {
    return Array.from({ length: COMMENT_COUNT }, (_, i) => ({
        id: reviewId * 1000 + i + 1,
        body: `${prefix} ${i + 1}`,
        user: { login: "Proval_Bot" },
        created_at: `2026-08-13T01:${String(i).padStart(2, "0")}:00Z`,
        path: "src/a.ts",
        line: 3,
    }));
}

function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("ForgejoProvider pagination behavior", () => {
    it("pages reviews but calls unpaginated comment endpoints once", async () => {
        const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
            const url = new URL(typeof input === "string" ? input : input.toString());
            const page = Number(url.searchParams.get("page") ?? "1");
            const path = url.pathname;

            if (path.endsWith("/issues/7/comments")) {
                return jsonResponse(commentItems(0, "comment"));
            }
            if (path.endsWith("/pulls/7/reviews")) {
                return jsonResponse(
                    pageItems(page, REVIEW_PAGE_COUNT, (i) => ({
                        id: i + 1,
                        comments_count: i === 0 || i === PAGE_SIZE ? 1 : 0,
                    })),
                );
            }
            const reviewMatch = path.match(/\/pulls\/7\/reviews\/(\d+)\/comments$/);
            if (reviewMatch) {
                const reviewId = Number(reviewMatch[1]);
                return jsonResponse(commentItems(reviewId, `inline ${reviewId}:`));
            }
            throw new Error(`Unexpected URL: ${url.toString()}`);
        }) as typeof fetch);

        try {
            const provider = new ForgejoProvider("https://forgejo.example.com", "token", "org", "repo");
            const commentList = await provider.fetchPullRequestCommentList(7);
            expect(commentList.length).toBe(COMMENT_COUNT);
            expect(commentList.at(-1)?.id).toBe(COMMENT_COUNT);

            const inlineReviewList = await provider.fetchPullRequestInlineReviewList(7);
            expect(inlineReviewList.length).toBeGreaterThan(0);
            expect(inlineReviewList.reduce((sum, review) => sum + review.commentList.length, 0)).toBe(
                COMMENT_COUNT * 2,
            );

            const requestUrlList = fetchSpy.mock.calls.map(
                ([input]) =>
                    new URL(typeof input === "string" ? input : input.toString()).pathname +
                    new URL(typeof input === "string" ? input : input.toString()).search,
            );
            expect(requestUrlList).toContain("/api/v1/repos/org/repo/issues/7/comments");
            expect(requestUrlList.filter((url) => url.includes("/issues/7/comments"))).toHaveLength(1);
            expect(requestUrlList).toContain("/api/v1/repos/org/repo/pulls/7/reviews?page=3&limit=50");
            expect(requestUrlList.filter((url) => url.includes("/pulls/7/reviews/1/comments"))).toHaveLength(1);
            expect(requestUrlList.filter((url) => url.includes("/pulls/7/reviews/31/comments"))).toHaveLength(1);
        } finally {
            fetchSpy.mockRestore();
        }
    });

    it("does not paginate issue comments when the server ignores page", async () => {
        const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
            const url = new URL(typeof input === "string" ? input : input.toString());
            if (url.pathname.endsWith("/issues/7/comments")) {
                return jsonResponse(commentItems(0, "issue comment"));
            }
            throw new Error(`Unexpected URL: ${url.toString()}`);
        }) as typeof fetch);

        try {
            const provider = new ForgejoProvider("https://forgejo.example.com", "token", "org", "repo");
            const commentList = await provider.fetchIssueCommentList(7);
            expect(commentList.length).toBe(COMMENT_COUNT);
            expect(fetchSpy.mock.calls.length).toBe(1);
            const pageList = await provider.fetchIssueCommentList(7, { page: 2, limit: 10 });
            expect(pageList.map((comment) => comment.id)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
            expect(fetchSpy.mock.calls.length).toBe(2);
        } finally {
            fetchSpy.mockRestore();
        }
    });
});
