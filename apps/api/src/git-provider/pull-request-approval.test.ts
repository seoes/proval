import { afterEach, describe, expect, it, spyOn } from "bun:test";
import type { Octokit } from "@octokit/rest";
import { GitHubProvider } from "./github.js";
import { GitLabProvider } from "./gitlab.js";
import { ForgejoProvider } from "./forgejo.js";

type GitHubReview = { id: number; state: string; user?: { login?: string } | null };

function createFakeGitHub(pages: GitHubReview[][]) {
    const createReviewCalls: Array<Record<string, unknown>> = [];
    const listReviewsCalls: Array<Record<string, unknown>> = [];
    const dismissReviewCalls: Array<Record<string, unknown>> = [];

    const octokit = {
        pulls: {
            createReview: async (params: Record<string, unknown>) => {
                createReviewCalls.push(params);
                return { data: {} };
            },
            listReviews: async (params: Record<string, unknown>) => {
                listReviewsCalls.push(params);
                const page = Number(params.page);
                const data = pages[page - 1] ?? [];
                const link = page < pages.length ? `<https://api.github.test/page${page + 1}>; rel="next"` : undefined;
                return { data, headers: { link } };
            },
            dismissReview: async (params: Record<string, unknown>) => {
                dismissReviewCalls.push(params);
                for (const review of pages.flat()) {
                    if (review.id === params.review_id) {
                        review.state = "DISMISSED";
                    }
                }
                return { data: {} };
            },
        },
    };

    return {
        octokit: octokit as unknown as Octokit,
        createReviewCalls,
        listReviewsCalls,
        dismissReviewCalls,
    };
}

type FetchCall = { url: string; method: string; body: unknown };

function mockFetch(handler: (call: FetchCall, url: URL) => Response) {
    const calls: FetchCall[] = [];
    const spy = spyOn(globalThis, "fetch").mockImplementation((async (input, init) => {
        const request = input instanceof Request ? input : null;
        const url = new URL(request ? request.url : String(input));
        const rawBody = request ? await request.text() : init?.body ? String(init.body) : "";
        let body: unknown = undefined;
        if (rawBody) {
            try {
                body = JSON.parse(rawBody);
            } catch {
                body = rawBody;
            }
        }
        const call: FetchCall = {
            url: url.toString(),
            method: (request?.method ?? init?.method ?? "GET").toUpperCase(),
            body,
        };
        calls.push(call);
        return handler(call, url);
    }) as typeof fetch);
    return { calls, spy };
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

describe("GitHubProvider approval", () => {
    it("sends the reviewed commit SHA with APPROVE", async () => {
        const fake = createFakeGitHub([[]]);
        const provider = new GitHubProvider(fake.octokit, "team", "repo", "ProvalBot");

        await provider.approvePullRequest(12, "abc123");

        expect(fake.createReviewCalls).toEqual([
            { owner: "team", repo: "repo", pull_number: 12, event: "APPROVE", commit_id: "abc123" },
        ]);
    });

    it("dismisses only bot approvals across all review pages", async () => {
        const fake = createFakeGitHub([
            [
                { id: 1, state: "APPROVED", user: { login: "human" } },
                { id: 2, state: "DISMISSED", user: { login: "ProvalBot" } },
            ],
            [
                { id: 3, state: "APPROVED", user: null },
                { id: 4, state: "APPROVED", user: { login: "PROVALBOT" } },
                { id: 5, state: "COMMENTED", user: { login: "ProvalBot" } },
            ],
        ]);
        const provider = new GitHubProvider(fake.octokit, "team", "repo", "provalbot");

        await provider.unapprovePullRequest(12);

        expect(fake.listReviewsCalls).toHaveLength(2);
        expect(fake.listReviewsCalls[0].per_page).toBe(100);
        expect(fake.listReviewsCalls[1].page).toBe(2);
        expect(fake.dismissReviewCalls.map((call) => call.review_id)).toEqual([4]);
        expect(fake.dismissReviewCalls[0].message).toBe("Dismissed by bot");
    });

    it("dismisses every active bot approval and re-running finds none left", async () => {
        const fake = createFakeGitHub([
            [
                { id: 10, state: "APPROVED", user: { login: "ProvalBot" } },
                { id: 11, state: "APPROVED", user: { login: "provalbot" } },
                { id: 12, state: "APPROVED", user: { login: "someone" } },
            ],
        ]);
        const provider = new GitHubProvider(fake.octokit, "team", "repo", "ProvalBot");

        await provider.unapprovePullRequest(12);
        expect(fake.dismissReviewCalls.map((call) => call.review_id)).toEqual([10, 11]);

        await provider.unapprovePullRequest(12);
        expect(fake.dismissReviewCalls.map((call) => call.review_id)).toEqual([10, 11]);
    });

    it("propagates listReviews and dismissReview errors", async () => {
        const fakeForList = createFakeGitHub([[]]);
        const providerForList = new GitHubProvider(fakeForList.octokit, "team", "repo", "ProvalBot");
        fakeForList.octokit.pulls.listReviews = (async () => {
            throw new Error("list failed");
        }) as unknown as typeof fakeForList.octokit.pulls.listReviews;
        await expect(providerForList.unapprovePullRequest(12)).rejects.toThrow("list failed");

        const fake2 = createFakeGitHub([[{ id: 1, state: "APPROVED", user: { login: "ProvalBot" } }]]);
        const provider2 = new GitHubProvider(fake2.octokit, "team", "repo", "ProvalBot");
        fake2.octokit.pulls.dismissReview = (async () => {
            throw new Error("dismiss failed");
        }) as unknown as typeof fake2.octokit.pulls.dismissReview;
        await expect(provider2.unapprovePullRequest(12)).rejects.toThrow("dismiss failed");
    });
});

describe("GitLabProvider approval", () => {
    let restore: (() => void) | undefined;

    afterEach(() => {
        restore?.();
        restore = undefined;
    });

    it("sends sha in approve and propagates 409", async () => {
        const { calls, spy } = mockFetch(() => jsonResponse({}, 201));
        restore = () => spy.mockRestore();
        const provider = new GitLabProvider("https://gitlab.test", "token", 42);

        await provider.approvePullRequest(7, "deadbeef");

        const approveCall = calls.find((call) => call.url.includes("/merge_requests/7/approve"));
        expect(approveCall?.method).toBe("POST");
        expect((approveCall?.body as { sha?: string })?.sha).toBe("deadbeef");

        const failing = mockFetch(() => jsonResponse({ message: "SHA mismatch" }, 409));
        restore = () => {
            failing.spy.mockRestore();
            spy.mockRestore();
        };
        const failingProvider = new GitLabProvider("https://gitlab.test", "token", 42);
        await expect(failingProvider.approvePullRequest(7, "stale")).rejects.toThrow();
    });

    it("skips unapprove when user_has_approved is false", async () => {
        const { calls, spy } = mockFetch(() => jsonResponse({ user_has_approved: false }));
        restore = () => spy.mockRestore();
        const provider = new GitLabProvider("https://gitlab.test", "token", 42);

        await provider.unapprovePullRequest(7);

        expect(calls).toHaveLength(1);
        expect(calls[0].url).toContain("/api/v4/projects/42/merge_requests/7/approvals");
        expect(calls[0].method).toBe("GET");
    });

    it("calls unapprove once when user_has_approved is true", async () => {
        const { calls, spy } = mockFetch((call) =>
            call.method === "GET" ? jsonResponse({ user_has_approved: true }) : jsonResponse({}, 204),
        );
        restore = () => spy.mockRestore();
        const provider = new GitLabProvider("https://gitlab.test", "token", 42);

        await provider.unapprovePullRequest(7);

        expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
            "GET https://gitlab.test/api/v4/projects/42/merge_requests/7/approvals",
            "POST https://gitlab.test/api/v4/projects/42/merge_requests/7/unapprove",
        ]);
    });

    it("propagates 404 from unapprove when approval exists", async () => {
        const { spy } = mockFetch((call) =>
            call.method === "GET" ? jsonResponse({ user_has_approved: true }) : jsonResponse({ message: "404" }, 404),
        );
        restore = () => spy.mockRestore();
        const provider = new GitLabProvider("https://gitlab.test", "token", 42);

        await expect(provider.unapprovePullRequest(7)).rejects.toThrow();
    });
});

describe("ForgejoProvider approval", () => {
    let restore: (() => void) | undefined;

    afterEach(() => {
        restore?.();
        restore = undefined;
    });

    it("sends commit_id with APPROVED event", async () => {
        const { calls, spy } = mockFetch(() => jsonResponse({ id: 1 }));
        restore = () => spy.mockRestore();
        const provider = new ForgejoProvider("https://forgejo.test", "token", "team", "repo");

        await provider.approvePullRequest(7, "abc123");

        expect(calls).toHaveLength(1);
        expect(calls[0].method).toBe("POST");
        expect(calls[0].body).toEqual({ body: "", event: "APPROVED", commit_id: "abc123" });
    });

    it("dismisses only active bot approvals across pages", async () => {
        const pages: Record<string, unknown[]> = {
            "1": [
                { id: 1, state: "APPROVED", user: { login: "ProvalBot" }, dismissed: true },
                { id: 2, state: "APPROVED", user: { login: "human" } },
                { id: 3, state: "APPROVED", user: null },
            ],
            "2": [
                { id: 4, state: "APPROVED", user: { login: "PROVALBOT" }, dismissed: false },
                { id: 5, state: "APPROVED", user: { login: "provalbot" }, stale: true },
            ],
        };
        const { calls, spy } = mockFetch((call, url) => {
            if (call.method === "GET" && url.pathname.endsWith("/user")) {
                return jsonResponse({ login: "provalbot" });
            }
            if (call.method === "GET") {
                return jsonResponse(pages[url.searchParams.get("page") ?? "1"] ?? []);
            }
            return jsonResponse({}, 200);
        });
        restore = () => spy.mockRestore();
        const provider = new ForgejoProvider("https://forgejo.test", "token", "team", "repo");

        await provider.unapprovePullRequest(7);

        const getPages = calls.filter((call) => call.method === "GET" && call.url.includes("/reviews?page="));
        expect(getPages.map((call) => call.url)).toEqual([
            "https://forgejo.test/api/v1/repos/team/repo/pulls/7/reviews?page=1&limit=50",
            "https://forgejo.test/api/v1/repos/team/repo/pulls/7/reviews?page=2&limit=50",
            "https://forgejo.test/api/v1/repos/team/repo/pulls/7/reviews?page=3&limit=50",
        ]);
        const dismissals = calls.filter((call) => call.method === "POST" && call.url.includes("/dismissals"));
        expect(dismissals.map((call) => call.url)).toEqual([
            "https://forgejo.test/api/v1/repos/team/repo/pulls/7/reviews/4/dismissals",
            "https://forgejo.test/api/v1/repos/team/repo/pulls/7/reviews/5/dismissals",
        ]);
        expect(dismissals[0].body).toEqual({ message: "Dismissed by bot" });
    });

    it("accepts reviewer/type review shape", async () => {
        const { calls, spy } = mockFetch((call, url) => {
            if (url.pathname.endsWith("/user")) return jsonResponse({ login: "provalbot" });
            if (call.method === "GET" && url.searchParams.get("page") === "1") {
                return jsonResponse([{ id: 12, type: "approved", reviewer: { login: "PROVALBOT" } }]);
            }
            if (call.method === "GET") return jsonResponse([]);
            return jsonResponse({}, 200);
        });
        restore = () => spy.mockRestore();
        const provider = new ForgejoProvider("https://forgejo.test", "token", "team", "repo");

        await provider.unapprovePullRequest(7);

        const dismissals = calls.filter((call) => call.method === "POST" && call.url.includes("/dismissals"));
        expect(dismissals.map((call) => call.url)).toEqual([
            "https://forgejo.test/api/v1/repos/team/repo/pulls/7/reviews/12/dismissals",
        ]);
    });

    it("does nothing when there is no active bot approval", async () => {
        const { calls, spy } = mockFetch((call, url) => {
            if (url.pathname.endsWith("/user")) return jsonResponse({ login: "provalbot" });
            if (url.searchParams.get("page") === "1") {
                return jsonResponse([{ id: 1, state: "APPROVED", user: { login: "provalbot" }, dismissed: true }]);
            }
            return jsonResponse([]);
        });
        restore = () => spy.mockRestore();
        const provider = new ForgejoProvider("https://forgejo.test", "token", "team", "repo");

        await provider.unapprovePullRequest(7);

        expect(calls.some((call) => call.method === "POST")).toBe(false);
    });

    it("propagates 403 from dismissals", async () => {
        const { spy } = mockFetch((call, url) => {
            if (url.pathname.endsWith("/user")) return jsonResponse({ login: "provalbot" });
            if (call.method === "GET" && url.searchParams.get("page") === "1") {
                return jsonResponse([{ id: 9, state: "APPROVED", user: { login: "provalbot" } }]);
            }
            if (call.method === "GET") return jsonResponse([]);
            return jsonResponse({ message: "forbidden" }, 403);
        });
        restore = () => spy.mockRestore();
        const provider = new ForgejoProvider("https://forgejo.test", "token", "team", "repo");

        await expect(provider.unapprovePullRequest(7)).rejects.toThrow();
    });
});
