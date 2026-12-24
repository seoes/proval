import { describe, expect, it, spyOn } from "bun:test";
import { ForgejoProvider } from "./forgejo.js";

const PAGE_SIZE = 30;
const COMMENT_PAGE_COUNT = 2;
const REVIEW_PAGE_COUNT = 2;

function pageItems<T>(page: number, pageCount: number, build: (index: number) => T): T[] {
    if (page > pageCount) return [];
    return Array.from({ length: PAGE_SIZE }, (_, offset) => build((page - 1) * PAGE_SIZE + offset));
}

function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe("ForgejoProvider list pagination with a 30-item server cap", () => {
    it("reads every page until an empty page for PR comments and inline review comments", async () => {
        const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
            const url = new URL(typeof input === "string" ? input : input.toString());
            const page = Number(url.searchParams.get("page") ?? "1");
            const path = url.pathname;

            if (path.endsWith("/issues/7/comments")) {
                return jsonResponse(
                    pageItems(page, COMMENT_PAGE_COUNT, (i) => ({
                        id: i + 1,
                        body: `comment ${i + 1}`,
                        user: { login: "Proval_Bot" },
                        created_at: `2026-08-13T00:${String(i).padStart(2, "0")}:00Z`,
                    })),
                );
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
                return jsonResponse(
                    pageItems(page, COMMENT_PAGE_COUNT, (i) => ({
                        id: reviewId * 1000 + i + 1,
                        body: `inline ${reviewId}:${i + 1}`,
                        user: { login: "Proval_Bot" },
                        created_at: `2026-08-13T01:${String(i).padStart(2, "0")}:00Z`,
                        path: "src/a.ts",
                        line: 3,
                    })),
                );
            }
            throw new Error(`Unexpected URL: ${url.toString()}`);
        }) as typeof fetch);

        try {
            const provider = new ForgejoProvider("https://forgejo.example.com", "token", "org", "repo");
            const commentList = await provider.fetchPullRequestCommentList(7);
            expect(commentList.length).toBe(PAGE_SIZE * COMMENT_PAGE_COUNT);
            expect(commentList.at(-1)?.id).toBe(PAGE_SIZE * COMMENT_PAGE_COUNT);

            const inlineReviewList = await provider.fetchPullRequestInlineReviewList(7);
            expect(inlineReviewList.length).toBeGreaterThan(0);
            expect(inlineReviewList.reduce((sum, review) => sum + review.commentList.length, 0)).toBe(
                PAGE_SIZE * COMMENT_PAGE_COUNT * 2,
            );

            const requestUrlList = fetchSpy.mock.calls.map(
                ([input]) =>
                    new URL(typeof input === "string" ? input : input.toString()).pathname +
                    new URL(typeof input === "string" ? input : input.toString()).search,
            );
            expect(requestUrlList).toContain("/api/v1/repos/org/repo/issues/7/comments?page=3&limit=50");
            expect(requestUrlList).toContain("/api/v1/repos/org/repo/pulls/7/reviews?page=3&limit=50");
            expect(requestUrlList).toContain("/api/v1/repos/org/repo/pulls/7/reviews/1/comments?page=3&limit=50");
        } finally {
            fetchSpy.mockRestore();
        }
    });
});
