import type { GitComment, GitProvider } from "../../../git-provider/types.js";
import { CommentService } from "../../../api/comment/comment.service.js";
import type { PriorFinding } from "./approval.js";

type FindingDraft = Omit<PriorFinding, "id"> & { createdAt: string };

function isDebugComment(body: string): boolean {
    return body.trimStart().startsWith("## Debug Comment");
}

function compareCreatedAt(a: { createdAt: string }, b: { createdAt: string }): number {
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
}

function findThreadRootComment(threadId: string, commentList: GitComment[]): GitComment | undefined {
    return commentList.find((comment) => String(comment.id) === threadId) ?? [...commentList].sort(compareCreatedAt)[0];
}

export async function loadPriorFindingList(
    provider: GitProvider,
    prIid: number,
    activityId: number,
): Promise<PriorFinding[]> {
    const [bot, inlineReviewList, commentList, replyList] = await Promise.all([
        provider.fetchCurrentUser(),
        provider.fetchPullRequestInlineReviewList(prIid),
        provider.fetchPullRequestCommentList(prIid),
        new CommentService().findReplyCommentList(activityId),
    ]);
    const botName = bot.username.toLowerCase();
    const replyKeySet = new Set(replyList.map((reply) => `${reply.type}:${reply.commentId}`));
    const isBot = (comment: GitComment) => comment.author.toLowerCase() === botName;
    const isIncluded = (source: "inline_review" | "comment", comment: GitComment) =>
        isBot(comment) && !replyKeySet.has(`${source}:${comment.id}`) && !isDebugComment(comment.body);

    const draftList: FindingDraft[] = [];

    for (const thread of inlineReviewList) {
        const root = findThreadRootComment(thread.id, thread.commentList);
        if (!root || !isBot(root)) continue;
        for (const comment of thread.commentList) {
            if (!isIncluded("inline_review", comment)) continue;
            draftList.push({
                source: "inline_review",
                commentId: comment.id,
                path: thread.path || null,
                line: thread.end.newLine ?? thread.end.oldLine ?? null,
                body: comment.body,
                isMarkedResolved: thread.isResolved,
                createdAt: comment.createdAt,
            });
        }
    }

    for (const comment of commentList) {
        if (!isIncluded("comment", comment)) continue;
        draftList.push({
            source: "comment",
            commentId: comment.id,
            path: null,
            line: null,
            body: comment.body,
            isMarkedResolved: false,
            createdAt: comment.createdAt,
        });
    }

    draftList.sort(compareCreatedAt);
    return draftList.map((draft, index) => ({
        id: `p-${index + 1}`,
        source: draft.source,
        commentId: draft.commentId,
        path: draft.path,
        line: draft.line,
        body: draft.body,
        isMarkedResolved: draft.isMarkedResolved,
    }));
}
