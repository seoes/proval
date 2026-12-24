import { describe, expect, it } from "bun:test";
import type { GitComment, GitPullRequestInlineReview } from "../../../git-provider/types.js";

if (process.env.PROVAL_PRIOR_FINDING_TEST_CHILD !== "1") {
    it("passes prior finding tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_PRIOR_FINDING_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
            stdout: "pipe",
            stderr: "pipe",
        });
        if (result.exitCode !== 0) {
            throw new Error(result.stdout.toString() + result.stderr.toString());
        }
        expect(result.exitCode).toBe(0);
    }, 120000);
} else {
    process.env.DB_FILE_NAME = ":memory:";
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 17).toString("base64");

    const { resolve } = await import("node:path");
    const {
        default: db,
        migrate,
        activityTable,
        commentTable,
        modelProviderTable,
        gitProviderAccessTable,
        repositoryTable,
    } = await import("@proval/db");
    const { encrypt } = await import("../../../util/encrypt.js");
    const { MockProvider } = await import("../../../../mock/provider.js");
    const { loadPriorFindingList } = await import("./prior-finding.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../../packages/db/src/migration") });

    const [modelProvider] = await db
        .insert(modelProviderTable)
        .values({ provider: "openai", label: "Test", baseUrl: "http://localhost:1234/v1", apiKey: encrypt("k") })
        .returning();
    const [access] = await db
        .insert(gitProviderAccessTable)
        .values({ provider: "gitlab", name: "Test", baseUrl: "https://gitlab.example.com", accessToken: encrypt("t") })
        .returning();
    const [repository] = await db
        .insert(repositoryTable)
        .values({
            path: "group/repo",
            provider: "gitlab",
            gitProviderAccessId: access.id,
            gitProviderRepositoryId: 5,
            accessToken: encrypt("t"),
            modelProviderId: modelProvider.id,
            modelName: "test-model",
        })
        .returning();

    async function insertActivity(type: "pr_review" | "pr_reply", targetIid: number) {
        const [row] = await db
            .insert(activityTable)
            .values({
                repositoryId: repository.id,
                repositoryPath: repository.path,
                provider: "gitlab",
                modelProviderId: modelProvider.id,
                modelName: "test-model",
                type,
                status: "completed",
                targetIid,
            })
            .returning();
        return row.id;
    }

    function comment(id: number, body: string, author: string, minutes: number): GitComment {
        return { id, body, author, createdAt: `2026-08-13T00:${String(minutes).padStart(2, "0")}:00Z` };
    }

    function thread(id: string, commentList: GitComment[], isResolved = false): GitPullRequestInlineReview {
        return {
            id,
            path: "src/a.ts",
            start: { type: "new", newLine: 1 },
            end: { type: "new", newLine: commentList[0] ? 3 : 1 },
            createdAt: commentList[0]?.createdAt ?? "2026-08-13T00:00:00Z",
            isResolved,
            commentList,
        };
    }

    function provider(
        commentList: GitComment[],
        inlineReviewList: GitPullRequestInlineReview[],
        botUsername = "Proval_Bot",
    ) {
        return new MockProvider({
            detail: {
                title: "Test",
                description: null,
                sourceBranch: "feature",
                targetBranch: "main",
                author: "dev",
                state: "opened",
            },
            diffs: [],
            currentUser: { username: botUsername },
            commentList,
            inlineReviewList,
        });
    }

    describe("loadPriorFindingList", () => {
        it("excludes human-started threads and bot replies, matches bot name case-insensitively, keeps resolved threads", async () => {
            const humanThread = thread("10", [
                comment(10, "Human review", "alice", 1),
                comment(11, "Bot reply in human thread", "proval_bot", 2),
            ]);
            const botThread = thread(
                "20",
                [
                    comment(20, "Bot inline finding", "PROVAL_BOT", 3),
                    comment(21, "Bot reply in own thread", "Proval_Bot", 4),
                    comment(22, "Human reply", "alice", 5),
                    comment(23, "## Debug Comment\nusage", "proval_bot", 6),
                ],
                true,
            );
            const p = provider(
                [
                    comment(30, "Bot summary finding", "proval_bot", 7),
                    comment(31, "## Debug Comment\nusage", "proval_bot", 8),
                    comment(32, "Human comment", "alice", 9),
                ],
                [humanThread, botThread],
            );
            const activityId = await insertActivity("pr_review", 7);

            const result = await loadPriorFindingList(p, 7, activityId);
            expect(result).toEqual([
                {
                    id: "p-1",
                    source: "inline_review",
                    commentId: 20,
                    path: "src/a.ts",
                    line: 3,
                    body: "Bot inline finding",
                    isMarkedResolved: true,
                },
                {
                    id: "p-2",
                    source: "inline_review",
                    commentId: 21,
                    path: "src/a.ts",
                    line: 3,
                    body: "Bot reply in own thread",
                    isMarkedResolved: true,
                },
                {
                    id: "p-3",
                    source: "comment",
                    commentId: 30,
                    path: null,
                    line: null,
                    body: "Bot summary finding",
                    isMarkedResolved: false,
                },
            ]);
        });

        it("uses the oldest comment when no comment id matches the thread id, and a matching id when present", async () => {
            const fallbackExcluded = provider(
                [],
                [thread("99", [comment(101, "Human oldest", "alice", 1), comment(100, "Bot newer", "proval_bot", 2)])],
            );
            expect(await loadPriorFindingList(fallbackExcluded, 7, 0)).toEqual([]);

            const matchedRoot = provider(
                [],
                [thread("99", [comment(101, "Human older", "alice", 1), comment(99, "Bot root", "proval_bot", 2)])],
            );
            expect((await loadPriorFindingList(matchedRoot, 7, 0)).map((f) => f.body)).toEqual(["Bot root"]);
        });

        it("loads more than 50 findings and excludes DB-recorded replies", async () => {
            const commentList = Array.from({ length: 55 }, (_, i) =>
                comment(i + 1, `Bot finding ${i + 1}`, "proval_bot", i + 1),
            );
            const activityId = await insertActivity("pr_review", 8);
            const replyActivityId = await insertActivity("pr_reply", 8);
            await db
                .insert(commentTable)
                .values({ activityId: replyActivityId, type: "comment", commentId: 3, body: "reply" });
            await db
                .insert(commentTable)
                .values({ activityId: replyActivityId, type: "inline_review", commentId: 4, body: "reply" });
            // A reply on another PR must not affect this PR.
            const otherPrReplyId = await insertActivity("pr_reply", 99);
            await db
                .insert(commentTable)
                .values({ activityId: otherPrReplyId, type: "comment", commentId: 5, body: "reply" });

            const { CommentService } = await import("../../../api/comment/comment.service.js");
            expect(await new CommentService().findReplyCommentList(activityId)).toEqual([
                { type: "comment", commentId: 3 },
                { type: "inline_review", commentId: 4 },
            ]);
            const inlineReviewList = [
                thread("400", [
                    comment(400, "Bot inline", "proval_bot", 56),
                    comment(4, "DB inline reply", "proval_bot", 57),
                ]),
            ];
            const result = await loadPriorFindingList(provider(commentList, inlineReviewList), 8, activityId);
            expect(result.length).toBe(55);
            expect(result.map((f) => f.id)).toContain("p-55");
            expect(
                result.some(
                    (f) =>
                        (f.source === "comment" && f.commentId === 3) ||
                        (f.source === "inline_review" && f.commentId === 4),
                ),
            ).toBe(false);
            expect(result.some((f) => f.source === "comment" && f.commentId === 5)).toBe(true);
            expect(result.some((f) => f.source === "inline_review" && f.commentId === 400)).toBe(true);
        });

        it("propagates provider errors", async () => {
            const p = provider([], []);
            p.fetchPullRequestCommentList = async () => {
                throw new Error("provider down");
            };
            await expect(loadPriorFindingList(p, 7, 0)).rejects.toThrow("provider down");
        });
    });
}
