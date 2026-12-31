import {
    emojiList,
    type GitComment,
    type GitCommentTarget,
    type GitCodeSearchResult,
    type GitDiffMultiLine,
    type GitDiffSingleLine,
    type GitIssue,
    type GitRepositoryLabel,
    type GitPullRequest,
    type GitPullRequestInlineReview,
    type GitPullRequestVersion,
    type GitProvider,
    type GitRelatedItem,
    type GitRepository,
    type GitTree,
    type GitUser,
    type GitUserPermissionIdentity,
    type GitRepositoryListItem,
    type GitEmoji,
    type GitEmojiTarget,
    type ListPaginationOptions,
} from "./types.js";
import { log, logError } from "../util/log.js";
import {
    buildInlineReviewList,
    findInlineReviewById,
    resolveInlineReviewRootId,
    type InlineReviewComment,
} from "./inline-review.js";

/** Forgejo `POST /pulls/{index}/reviews` `comments[]` item (Gitea CreatePullReviewComment; maps to inline review). */
type ForgejoInlineReviewCommentDraft = {
    path: string;
    body: string;
    old_position: number;
    new_position: number;
};

export class ForgejoProvider implements GitProvider {
    /** In-memory drafts for one PR review run. `submitPullRequestReview` posts them as bulk `POST /reviews`. */
    private reviewBuffer: ForgejoInlineReviewCommentDraft[] = [];
    private reviewBufferPrIid: number | null = null;
    private reviewBufferCommitId: string | null = null;
    private reviewBufferSeq = 0;
    private flushedInlineCommentList: GitComment[] = [];
    /** Loaded once so deleting many inline comments does not list every review each time. */
    private reviewIdByCommentId: Map<number, number | null> | null = null;

    private instanceType: "gitea" | "forgejo" | null = null;
    private instanceTypeRequest: Promise<Response> | null = null;

    constructor(
        private readonly baseUrl: string,
        private readonly token: string,
        private readonly owner: string,
        private readonly repo: string,
        private readonly repositoryId = 0,
    ) {}

    private buildUrl(path: string): URL {
        const base = this.baseUrl.replace(/\/+$/, "");
        const normalizedPath = path.startsWith("/") ? path : `/${path}`;
        return new URL(`${base}${normalizedPath}`);
    }

    private async getInstanceType(): Promise<"gitea" | "forgejo"> {
        if (this.instanceType !== null) {
            return this.instanceType;
        }

        const url = this.buildUrl("/api/forgejo/v1/version");
        const hostname = url.hostname.toLowerCase();

        if (hostname === "codeberg.org" || hostname.endsWith(".codeberg.org")) {
            this.instanceType = "forgejo";
            return this.instanceType;
        }
        if (hostname === "gitea.com" || hostname.endsWith(".gitea.com")) {
            this.instanceType = "gitea";
            return this.instanceType;
        }

        const headerRecord: Record<string, string> = {};
        if (this.token) {
            headerRecord.Authorization = `token ${this.token}`;
        }

        this.instanceTypeRequest ??= fetch(url.toString(), {
            headers: headerRecord,
            signal: AbortSignal.timeout(5000),
        });

        try {
            const response = await this.instanceTypeRequest;
            if (response.status < 400) {
                this.instanceType = "forgejo";
                return "forgejo";
            }
            if (response.status === 404 || response.status === 405) {
                this.instanceType = "gitea";
                return "gitea";
            }
            log(`Determining instance type returned status ${response.status}, defaulting to Forgejo`, "Forgejo");
            this.instanceTypeRequest = null;
            return "forgejo";
        } catch (error) {
            logError(
                `Failed to determine instance type (fetch to ${url.toString()} failed, defaulting to Forgejo instance): ${error instanceof Error ? error.message : String(error)}`,
            );
            this.instanceTypeRequest = null;
            return "forgejo";
        }
    }

    public async fetchCurrentUser(): Promise<GitUser> {
        const user = await this.requestJson<{
            login: string;
        }>("/user");
        return { username: user.login };
    }

    public async isConnectedAccountCollaborator(): Promise<boolean> {
        const user = await this.fetchCurrentUser();
        const level = await this.fetchUserPermission({ login: user.username });
        return level > 0;
    }

    public async fetchUserPermission(identity: GitUserPermissionIdentity): Promise<number> {
        if (!("login" in identity) || !identity.login) {
            throw new Error("Forgejo fetchUserPermission requires login");
        }

        try {
            const result = await this.requestJson<{
                permission?: string;
                role_name?: string;
            }>(`/repos/${this.owner}/${this.repo}/collaborators/${identity.login}/permission`);
            if (result.role_name === "owner") return 5;
            return forgejoPermissionToLevel(result.permission ?? "none");
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (status === 404) return 0;
            throw error;
        }
    }

    public async fetchRepositoryDetail(): Promise<GitRepository> {
        const repository = await this.requestJson<{
            id: number;
            name: string;
            description: string | null;
            default_branch: string;
        }>(`/repos/${this.owner}/${this.repo}`);

        return {
            id: repository.id,
            name: repository.name,
            description: repository.description,
            defaultBranch: repository.default_branch ?? "main",
        };
    }

    public async fetchRepositoryPath(): Promise<string> {
        if (this.repositoryId > 0) {
            const repository = await this.requestJson<{ full_name: string }>(`/repositories/${this.repositoryId}`);
            const path = repository.full_name?.trim();
            if (!path) {
                throw new Error("Forgejo repository path is missing");
            }
            return path;
        }
        const repository = await this.requestJson<{ full_name: string }>(`/repos/${this.owner}/${this.repo}`);
        const path = repository.full_name?.trim();
        if (!path) {
            throw new Error("Forgejo repository path is missing");
        }
        return path;
    }

    public async fetchGitRepositoryUrl(): Promise<string> {
        const path = await this.fetchRepositoryPath();
        const host = this.baseUrl.replace(/\/$/, "");
        return `${host}/${path}.git`;
    }

    public async fetchGitRepositoryAuthHeader(): Promise<string> {
        return `Authorization: token ${this.token}`;
    }

    public getPullRequestHeadFetchRef(prIid: number): string {
        return `refs/pull/${prIid}/head`;
    }

    public getBranchFetchRef(branch: string): string {
        return `refs/heads/${branch}`;
    }

    public async fetchPullRequestDetail(prIid: number): Promise<GitPullRequest> {
        const pr = await this.requestJson<{
            title: string;
            body: string | null;
            head: { ref: string };
            base: { ref: string };
            user: { login: string } | null;
            state: string;
            merged: boolean;
        }>(`/repos/${this.owner}/${this.repo}/pulls/${prIid}`);

        return {
            title: pr.title,
            description: pr.body,
            sourceBranch: pr.head.ref,
            targetBranch: pr.base.ref,
            author: pr.user?.login ?? "",
            state: pr.merged ? "merged" : pr.state === "open" ? "opened" : "closed",
        };
    }

    public async fetchPullRequestChangedFileCount(prIid: number): Promise<number> {
        const pr = await this.requestJson<{ changed_files?: number }>(
            `/repos/${this.owner}/${this.repo}/pulls/${prIid}`,
        );
        return pr.changed_files ?? 0;
    }

    public async fetchPullRequestCommentList(prIid: number, options?: ListPaginationOptions): Promise<GitComment[]> {
        const path = `/repos/${this.owner}/${this.repo}/issues/${prIid}/comments`;
        const commentList: GitComment[] = [];
        if (options) {
            const data = await this.requestJson<
                Array<{
                    id: number;
                    body: string;
                    user: { login: string } | null;
                    created_at: string;
                }>
            >(path);
            commentList.push(
                ...data.map((comment) => ({
                    id: comment.id,
                    body: comment.body,
                    author: comment.user?.login ?? "",
                    createdAt: comment.created_at,
                })),
            );
        } else {
            const data = await this.requestJson<
                Array<{
                    id: number;
                    body: string;
                    user: { login: string } | null;
                    created_at: string;
                }>
            >(path);
            commentList.push(
                ...data.map((comment) => ({
                    id: comment.id,
                    body: comment.body,
                    author: comment.user?.login ?? "",
                    createdAt: comment.created_at,
                })),
            );
        }
        commentList.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        if (options) {
            const start = (options.page - 1) * options.limit;
            return commentList.slice(start, start + options.limit);
        }
        return commentList;
    }

    public async fetchPullRequestReviewerList(prIid: number): Promise<string[]> {
        const pr = await this.requestJson<{
            requested_reviewers?: Array<{ login: string }> | null;
        }>(`/repos/${this.owner}/${this.repo}/pulls/${prIid}`);

        return (pr.requested_reviewers ?? []).map((r) => r.login);
    }

    public async fetchPullRequestVersion(prIid: number): Promise<GitPullRequestVersion> {
        const pr = await this.requestJson<{
            head: { sha: string };
            base: { sha: string };
            merge_base?: string;
        }>(`/repos/${this.owner}/${this.repo}/pulls/${prIid}`);

        return {
            headSha: pr.head.sha,
            baseSha: pr.base.sha,
            startSha: pr.merge_base ?? pr.base.sha,
        };
    }

    public async fetchIssueDetail(issueIid: number): Promise<GitIssue> {
        const issue = await this.requestJson<{
            title: string;
            body: string | null;
            state: string;
            user: { login: string } | null;
            labels?: Array<{ name: string } | string>;
            is_locked?: boolean;
        }>(`/repos/${this.owner}/${this.repo}/issues/${issueIid}`);

        return {
            title: issue.title,
            description: issue.body,
            author: issue.user?.login ?? "",
            state: issue.is_locked ? "locked" : issue.state === "closed" ? "closed" : "opened",
            labels: (issue.labels ?? []).map((label) => (typeof label === "string" ? label : label.name)),
        };
    }

    private async fetchRepositoryLabelRecordList(): Promise<Array<{ id: number; name: string; description?: string }>> {
        const labelList: Array<{ id: number; name: string; description?: string }> = [];
        for (let page = 1; ; page++) {
            const pageList = await this.requestJson<Array<{ id: number; name: string; description?: string }>>(
                `/repos/${this.owner}/${this.repo}/labels?limit=50&page=${page}`,
            );
            labelList.push(...pageList);
            if (pageList.length < 50) break;
        }
        return labelList;
    }

    public async fetchRepositoryLabelList(): Promise<GitRepositoryLabel[]> {
        const labelList = await this.fetchRepositoryLabelRecordList();
        return labelList.map((label) => ({
            name: label.name,
            description: label.description?.trim() ? label.description : null,
        }));
    }

    public async addIssueLabel(issueIid: number, label: string): Promise<void> {
        const labelList = await this.fetchRepositoryLabelRecordList();
        const match = labelList.find((item) => item.name === label);
        if (!match) {
            throw new Error(`Unknown label: ${label}`);
        }
        await this.requestJson(`/repos/${this.owner}/${this.repo}/issues/${issueIid}/labels`, {
            method: "POST",
            body: JSON.stringify({ labels: [match.id] }),
        });
    }

    public async fetchIssueComment(issueIid: number, commentId: number): Promise<GitComment> {
        return this.fetchPullRequestComment(issueIid, commentId);
    }

    public async fetchIssueCommentList(issueIid: number, options?: ListPaginationOptions): Promise<GitComment[]> {
        const path = `/repos/${this.owner}/${this.repo}/issues/${issueIid}/comments`;
        const commentList: GitComment[] = [];
        if (options) {
            const data = await this.requestJson<
                Array<{
                    id: number;
                    body: string;
                    user: { login: string } | null;
                    created_at: string;
                }>
            >(path);
            commentList.push(
                ...data.map((comment) => ({
                    id: comment.id,
                    body: comment.body,
                    author: comment.user?.login ?? "",
                    createdAt: comment.created_at,
                })),
            );
        } else {
            const data = await this.requestJson<
                Array<{
                    id: number;
                    body: string;
                    user: { login: string } | null;
                    created_at: string;
                }>
            >(path);
            commentList.push(
                ...data.map((comment) => ({
                    id: comment.id,
                    body: comment.body,
                    author: comment.user?.login ?? "",
                    createdAt: comment.created_at,
                })),
            );
        }
        commentList.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        if (options) {
            const start = (options.page - 1) * options.limit;
            return commentList.slice(start, start + options.limit);
        }
        return commentList;
    }

    public async createIssueComment(issueIid: number, body: string): Promise<GitComment> {
        const comment = await this.requestJson<{
            id: number;
            body: string;
            user: { login: string } | null;
            created_at: string;
        }>(`/repos/${this.owner}/${this.repo}/issues/${issueIid}/comments`, {
            method: "POST",
            body: JSON.stringify({ body }),
        });

        return {
            id: comment.id,
            body: comment.body,
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        };
    }

    public async createPullRequestComment(prIid: number, body: string): Promise<GitComment> {
        await this.submitPullRequestReview(prIid);
        return this.createIssueComment(prIid, body);
    }

    public async deleteComment(target: GitCommentTarget): Promise<void> {
        const path = `/repos/${this.owner}/${this.repo}/issues/comments/${target.commentId}`;
        if (target.type !== "inline_review_comment") {
            await this.requestJson(path, { method: "DELETE" });
            return;
        }

        if ((await this.getInstanceType()) === "forgejo") {
            // The issue comment endpoint answers 204 for an inline comment without deleting it.
            this.reviewIdByCommentId ??= new Map(
                (await this.fetchPullRequestInlineReviewCommentList(target.prIid)).map((comment) => [
                    comment.id,
                    comment.reviewId ?? null,
                ]),
            );
            const reviewId = this.reviewIdByCommentId.get(target.commentId);
            if (reviewId == null) return;
            await this.requestJson(
                `/repos/${this.owner}/${this.repo}/pulls/${target.prIid}/reviews/${reviewId}/comments/${target.commentId}`,
                { method: "DELETE" },
            );
            return;
        }

        await this.requestJson(path, { method: "DELETE" });
        // Older Gitea versions answer 204 without deleting an inline comment, so confirm it is gone.
        try {
            await this.requestJson(path);
        } catch (error) {
            if ((error as { status?: number }).status === 404) return;
            throw error;
        }
        throw new Error("This Gitea version cannot delete inline review comments");
    }

    public takeFlushedInlineCommentList(): GitComment[] {
        const commentList = this.flushedInlineCommentList;
        this.flushedInlineCommentList = [];
        return commentList;
    }

    public async fetchPullRequestComment(prIid: number, commentId: number): Promise<GitComment> {
        const comment = await this.requestJson<{
            id: number;
            body: string;
            user: { login: string } | null;
            created_at: string;
        }>(`/repos/${this.owner}/${this.repo}/issues/comments/${commentId}`);
        return {
            id: comment.id,
            body: comment.body,
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        };
    }

    public async fetchPullRequestInlineReviewComment(prIid: number, commentId: number): Promise<GitComment> {
        const comment = (await this.fetchPullRequestInlineReviewCommentList(prIid)).find(
            (item) => item.id === commentId,
        );
        if (!comment) {
            throw new Error(`Forgejo inline review comment not found: ${commentId}`);
        }
        return {
            id: comment.id,
            body: comment.body,
            author: comment.author,
            createdAt: comment.createdAt,
        };
    }

    public async resolvePrReplyTarget(
        prIid: number,
        commentId: number,
        match?: { body?: string; author?: string; createdAt?: string },
    ): Promise<{ commentId: number; inlineReviewId: string | null }> {
        const commentList = await this.fetchPullRequestInlineReviewCommentList(prIid);
        const byId = commentList.find((comment) => comment.id === commentId);
        if (byId) {
            return { commentId: byId.id, inlineReviewId: String(byId.inReplyToId ?? byId.id) };
        }
        if (!match || (match.body === undefined && match.author === undefined)) {
            return { commentId, inlineReviewId: null };
        }
        const picked = commentList
            .filter((comment) => {
                if (match.body !== undefined && comment.body !== match.body) return false;
                if (match.author !== undefined && comment.author !== match.author) return false;
                if (match.createdAt !== undefined && comment.createdAt !== match.createdAt) return false;
                return true;
            })
            .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
            .at(-1);
        if (!picked) {
            return { commentId, inlineReviewId: null };
        }
        return { commentId: picked.id, inlineReviewId: String(picked.inReplyToId ?? picked.id) };
    }

    public async resolveReviewedPrReplyTarget(
        prIid: number,
        review: {
            comments?: Array<{
                id: number;
                body?: string;
                in_reply_to?: number | null;
                user?: { login?: string };
            }>;
            content?: string;
            body?: string;
        },
        senderLogin?: string,
    ): Promise<{ commentId: number; inlineReviewId: string | null } | null> {
        const trigger = (review.comments ?? []).at(-1);
        if (trigger) {
            const fromList = await this.resolvePrReplyTarget(prIid, trigger.id, {
                body: trigger.body,
                author: trigger.user?.login,
            });
            if (fromList.inlineReviewId) {
                return fromList;
            }
            return { commentId: trigger.id, inlineReviewId: String(trigger.in_reply_to ?? trigger.id) };
        }

        const last = (await this.fetchPullRequestInlineReviewCommentList(prIid)).at(-1);
        if (last) {
            return { commentId: last.id, inlineReviewId: String(last.inReplyToId ?? last.id) };
        }

        const reviewBody = review.content ?? review.body ?? "";
        if (!reviewBody) {
            return null;
        }
        const picked = (await this.fetchPullRequestCommentList(prIid))
            .filter((comment) => comment.body === reviewBody && (!senderLogin || comment.author === senderLogin))
            .at(-1);
        return picked ? { commentId: picked.id, inlineReviewId: null } : null;
    }

    public async fetchPullRequestInlineReviewList(
        prIid: number,
        options?: ListPaginationOptions,
    ): Promise<GitPullRequestInlineReview[]> {
        const inlineReviewList = buildInlineReviewList(await this.fetchPullRequestInlineReviewCommentList(prIid));
        if (!options) {
            return inlineReviewList;
        }
        const start = (options.page - 1) * options.limit;
        return inlineReviewList.slice(start, start + options.limit);
    }

    public async fetchPullRequestInlineReview(
        prIid: number,
        inlineReviewId: string,
    ): Promise<GitPullRequestInlineReview> {
        const inlineReviewList = await this.fetchPullRequestInlineReviewList(prIid);
        const review = findInlineReviewById(inlineReviewList, inlineReviewId);
        if (!review) {
            throw new Error(`Inline review not found: ${inlineReviewId}`);
        }
        return review;
    }

    public async replyToPullRequestInlineReview(
        prIid: number,
        inlineReviewId: string,
        body: string,
    ): Promise<GitComment> {
        await this.submitPullRequestReview(prIid);

        const inlineReviewCommentList = await this.fetchPullRequestInlineReviewCommentList(prIid);
        const rootId = resolveInlineReviewRootId(Number(inlineReviewId), inlineReviewCommentList);
        const root = inlineReviewCommentList.find((comment) => comment.id === rootId);
        if (!root) {
            throw new Error(`Forgejo inline review comment not found: ${rootId}`);
        }

        const instanceType = await this.getInstanceType();

        type InlineReplyResponse = {
            id: number;
            body: string;
            user: { login: string } | null;
            created_at: string;
        };

        let comment: InlineReplyResponse;

        if (instanceType === "forgejo") {
            if (root.reviewId == null) {
                throw new Error(`Forgejo inline review comment missing reviewId: ${rootId}`);
            }
            try {
                comment = await this.requestJson<InlineReplyResponse>(
                    `/repos/${this.owner}/${this.repo}/pulls/${prIid}/reviews/${root.reviewId}/comments`,
                    {
                        method: "POST",
                        body: JSON.stringify({
                            body,
                            path: root.path ?? "",
                            old_position: root.originalLine ?? 0,
                            new_position: root.line ?? 0,
                        }),
                    },
                );
            } catch (error) {
                const status = (error as { status?: number }).status;
                if (status !== 404 && status !== 405) {
                    throw error;
                }
                comment = await this.replyToPullRequestInlineReviewViaGitea(prIid, rootId, root, body);
            }
        } else {
            comment = await this.replyToPullRequestInlineReviewViaGitea(prIid, rootId, root, body);
        }
        return {
            id: comment.id,
            body: comment.body,
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        };
    }

    private async replyToPullRequestInlineReviewViaGitea(
        prIid: number,
        rootId: number,
        root: InlineReviewComment,
        body: string,
    ): Promise<{ id: number; body: string; user: { login: string } | null; created_at: string }> {
        type InlineReplyResponse = {
            id: number;
            body: string;
            user: { login: string } | null;
            created_at: string;
        };

        try {
            return await this.requestJson<InlineReplyResponse>(
                `/repos/${this.owner}/${this.repo}/pulls/${prIid}/comments/${rootId}/replies`,
                {
                    method: "POST",
                    body: JSON.stringify({ body }),
                },
            );
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (status !== 404 && status !== 405) {
                throw error;
            }
            // Fallback for older Gitea instances without /comments/{id}/replies.
            // Note: POST /reviews creates a new top-level review comment without in_reply_to,
            // so Proval will observe this comment as a separate inline review thread root.
            const commitId = (await this.fetchPullRequestVersion(prIid)).headSha;
            const review = await this.requestJson<{ id: number }>(
                `/repos/${this.owner}/${this.repo}/pulls/${prIid}/reviews`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        event: "COMMENT",
                        body: "",
                        commit_id: commitId,
                        comments: [
                            {
                                path: root.path ?? "",
                                body,
                                old_position: root.originalLine ?? 0,
                                new_position: root.line ?? 0,
                            },
                        ],
                    }),
                },
            );
            const commentList = await this.requestJson<InlineReplyResponse[]>(
                `/repos/${this.owner}/${this.repo}/pulls/${prIid}/reviews/${review.id}/comments`,
            );
            const picked = commentList.filter((item) => item.body === body).at(-1) ?? commentList.at(-1);
            if (!picked) {
                throw new Error("Gitea inline review reply did not return a comment");
            }
            return picked;
        }
    }

    public async createCommentToSingleLine(
        prIid: number,
        body: string,
        position: GitDiffSingleLine,
    ): Promise<GitComment> {
        if (this.reviewBufferPrIid !== null && this.reviewBufferPrIid !== prIid) {
            this.reviewBuffer = [];
            this.reviewBufferCommitId = null;
            this.reviewBufferSeq = 0;
        }
        this.reviewBufferPrIid = prIid;
        if (!this.reviewBufferCommitId) {
            this.reviewBufferCommitId = position.headSha;
        }

        const newPos = position.newLine ?? 0;
        const oldPos = position.oldLine ?? 0;
        if (newPos === 0 && oldPos === 0) {
            throw new Error("Forgejo inline comment requires newLine or oldLine in position");
        }
        this.reviewBuffer.push({
            path: position.newPath,
            body,
            old_position: oldPos,
            new_position: newPos,
        });
        this.reviewBufferSeq += 1;

        return {
            id: -this.reviewBufferSeq,
            body,
            author: "",
            createdAt: new Date().toISOString(),
        };
    }

    public async createCommentToMultiLine(
        prIid: number,
        body: string,
        position: GitDiffMultiLine,
    ): Promise<GitComment> {
        if (this.reviewBufferPrIid !== null && this.reviewBufferPrIid !== prIid) {
            this.reviewBuffer = [];
            this.reviewBufferCommitId = null;
            this.reviewBufferSeq = 0;
        }
        this.reviewBufferPrIid = prIid;
        if (this.reviewBufferCommitId !== null) {
            this.reviewBufferCommitId = position.headSha;
        }

        let newPos = 0;
        let oldPos = 0;
        if (position.end.type === "new") {
            newPos = position.end.newLine ?? 0;
        } else {
            oldPos = position.end.oldLine ?? 0;
        }

        let text = body;
        if (position.start.type === "new" && position.end.type === "new") {
            const a = position.start.newLine;
            const b = position.end.newLine;
            if (a !== undefined && b !== undefined && a !== b) {
                text = `*(lines ${a}-${b})*\n\n${body}`;
            }
        } else if (position.start.type === "old" && position.end.type === "old") {
            const a = position.start.oldLine;
            const b = position.end.oldLine;
            if (a !== undefined && b !== undefined && a !== b) {
                text = `*(lines ${a}-${b})*\n\n${body}`;
            }
        }

        if (newPos === 0 && oldPos === 0) {
            throw new Error("Forgejo multiline comment requires a resolvable end line on old or new side");
        }

        this.reviewBuffer.push({
            path: position.newPath,
            body: text,
            old_position: oldPos,
            new_position: newPos,
        });
        this.reviewBufferSeq += 1;

        return {
            id: -this.reviewBufferSeq,
            body,
            author: "",
            createdAt: new Date().toISOString(),
        };
    }

    public async addEmoji(target: GitEmojiTarget, emoji: GitEmoji): Promise<void> {
        const content = emojiList[emoji]?.forgejo;
        if (!content) return;

        let path: string;
        switch (target.type) {
            case "pull_request":
                path = `/repos/${this.owner}/${this.repo}/issues/${target.prIid}/reactions`;
                break;
            case "issue":
                path = `/repos/${this.owner}/${this.repo}/issues/${target.issueIid}/reactions`;
                break;
            case "pull_request_comment":
            case "issue_comment":
            case "inline_review_comment":
                path = `/repos/${this.owner}/${this.repo}/issues/comments/${target.commentId}/reactions`;
                break;
        }

        try {
            await this.requestJson(path, {
                method: "POST",
                body: JSON.stringify({ content }),
            });
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (status === 404 || status === 422) return;
            throw error;
        }
    }

    public async removeEmoji(target: GitEmojiTarget, emoji: GitEmoji): Promise<void> {
        const content = emojiList[emoji]?.forgejo;
        if (!content) return;

        let path: string;
        switch (target.type) {
            case "pull_request":
                path = `/repos/${this.owner}/${this.repo}/issues/${target.prIid}/reactions`;
                break;
            case "issue":
                path = `/repos/${this.owner}/${this.repo}/issues/${target.issueIid}/reactions`;
                break;
            case "pull_request_comment":
            case "issue_comment":
            case "inline_review_comment":
                path = `/repos/${this.owner}/${this.repo}/issues/comments/${target.commentId}/reactions`;
                break;
        }

        try {
            await this.requestJson(path, {
                method: "DELETE",
                body: JSON.stringify({ content }),
            });
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (status === 404) return;
            if ((await this.getInstanceType()) === "forgejo" && (status === 400 || status === 422)) {
                try {
                    await this.requestJson(`${path}?content=${encodeURIComponent(content)}`, { method: "DELETE" });
                    return;
                } catch (fallbackError) {
                    const fallbackStatus = (fallbackError as { status?: number }).status;
                    if (fallbackStatus === 404) return;
                }
            }
            throw error;
        }
    }

    public async approvePullRequest(prIid: number, headSha: string): Promise<void> {
        await this.requestJson(`/repos/${this.owner}/${this.repo}/pulls/${prIid}/reviews`, {
            method: "POST",
            body: JSON.stringify({
                body: "",
                event: "APPROVED",
                commit_id: headSha,
            }),
        });
    }

    public async unapprovePullRequest(prIid: number): Promise<void> {
        const reviewPath = `/repos/${this.owner}/${this.repo}/pulls/${prIid}/reviews`;
        type PullReview = {
            id: number;
            state?: string;
            type?: string;
            dismissed?: boolean;
            user?: { login?: string } | null;
            reviewer?: { login?: string } | null;
        };
        const pullReviewList: PullReview[] = [];
        for (let page = 1; ; page++) {
            const pageList = await this.requestJson<PullReview[]>(`${reviewPath}?page=${page}&limit=50`);
            if (pageList.length === 0) {
                break;
            }
            pullReviewList.push(...pageList);
        }

        const currentUser = (await this.fetchCurrentUser()).username.toLowerCase();
        const botReviewList = pullReviewList.filter((r) => {
            const author = (r.reviewer?.login ?? r.user?.login)?.toLowerCase();
            const state = (r.state ?? r.type)?.toLowerCase();
            return author === currentUser && state === "approved" && r.dismissed !== true;
        });

        for (const review of botReviewList) {
            // Dismissing needs repo admin, while a reviewer can always delete their own review.
            await this.requestJson(`${reviewPath}/${review.id}`, { method: "DELETE" });
        }
    }

    public async assignPullRequestReviewer(prIid: number): Promise<void> {
        const user = await this.fetchCurrentUser();

        await this.requestJson(`/repos/${this.owner}/${this.repo}/pulls/${prIid}/requested_reviewers`, {
            method: "POST",
            body: JSON.stringify({
                reviewers: [user.username],
            }),
        });
    }

    public async fetchRepositoryList(): Promise<GitRepositoryListItem[]> {
        type ForgejoRepo = {
            id: number;
            name: string;
            full_name: string;
            description: string | null;
            default_branch: string;
        };

        const repoList: ForgejoRepo[] = [];
        for (let page = 1; ; page++) {
            const pageList = await this.requestJson<ForgejoRepo[]>(`/user/repos?page=${page}&limit=50`);
            if (pageList.length === 0) {
                break;
            }
            repoList.push(...pageList);
        }

        repoList.sort((a, b) => a.full_name.localeCompare(b.full_name));

        return repoList.map((repo) => ({
            id: repo.id,
            name: repo.name,
            fullName: repo.full_name,
            description: repo.description,
            defaultBranch: repo.default_branch ?? "main",
        }));
    }

    public async searchIssueList(query: string): Promise<GitRelatedItem[]> {
        const instanceType = await this.getInstanceType();
        const encoded = encodeURIComponent(query);

        type IssueRow = {
            number: number;
            title: string;
            body: string | null;
            state: string;
            user: { login: string } | null;
            html_url?: string;
        };

        let issueList: IssueRow[];

        try {
            issueList = await this.requestJson<IssueRow[]>(
                `/repos/${this.owner}/${this.repo}/issues?state=all&q=${encoded}&type=issues`,
            );
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (instanceType === "forgejo" && (status === 400 || status === 404 || status === 422)) {
                const list = await this.requestJson<IssueRow[]>(
                    `/repos/${this.owner}/${this.repo}/issues?state=all&search=${encoded}`,
                );
                issueList = list.filter((issue) => !issue.html_url?.includes("/pulls/"));
            } else {
                throw error;
            }
        }

        return issueList.map((issue) => ({
            number: issue.number,
            title: issue.title,
            description: issue.body,
            state: issue.state === "closed" ? "closed" : "opened",
            author: issue.user?.login ?? "",
            url: issue.html_url ?? "",
        }));
    }

    public async searchPullRequestList(query: string): Promise<GitRelatedItem[]> {
        const instanceType = await this.getInstanceType();
        const encoded = encodeURIComponent(query);

        type PullRow = {
            number: number;
            title: string;
            body: string | null;
            state: string;
            user: { login: string } | null;
            html_url?: string;
            merged?: boolean;
            pull_request?: {
                merged?: boolean;
            } | null;
        };

        let pullRequestList: PullRow[];

        try {
            pullRequestList = await this.requestJson<PullRow[]>(
                `/repos/${this.owner}/${this.repo}/issues?state=all&q=${encoded}&type=pulls`,
            );
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (instanceType === "forgejo" && (status === 400 || status === 404 || status === 422)) {
                pullRequestList = await this.requestJson<PullRow[]>(
                    `/repos/${this.owner}/${this.repo}/pulls?state=all&search=${encoded}`,
                );
            } else {
                throw error;
            }
        }

        return pullRequestList.map((pr) => {
            const isMerged = Boolean(pr.merged ?? pr.pull_request?.merged);
            return {
                number: pr.number,
                title: pr.title,
                description: pr.body,
                state: isMerged ? "merged" : pr.state === "closed" ? "closed" : "opened",
                author: pr.user?.login ?? "",
                url: pr.html_url ?? "",
            };
        });
    }

    public isCodeSearchSupported(): boolean {
        return false;
    }

    public async searchCodeList(_query: string, _ref: string): Promise<GitCodeSearchResult[]> {
        return [];
    }

    public async searchLineByKeyword(keyword: string, filePath: string, ref: string): Promise<GitCodeSearchResult[]> {
        const content = await this.fetchFileContent(filePath, ref);
        const results: GitCodeSearchResult[] = [];
        const lines = content.split("\n");
        const maxMatches = 50;

        for (let i = 0; i < lines.length && results.length < maxMatches; i++) {
            const line = lines[i];
            if (line.includes(keyword)) {
                results.push({ path: filePath, ref, snippet: line, line: i + 1 });
            }
        }
        return results;
    }

    public async fetchDirectoryTree(filePath: string, ref: string, _recursive?: boolean): Promise<GitTree[]> {
        const contents = await this.requestJson<
            | Array<{
                  name: string;
                  path: string;
                  type: string;
              }>
            | {
                  name: string;
                  path: string;
                  type: string;
              }
        >(`/repos/${this.owner}/${this.repo}/contents/${filePath}?ref=${encodeURIComponent(ref)}`);

        if (!Array.isArray(contents)) {
            return [];
        }

        return contents.map((item) => ({
            name: item.name,
            path: item.path,
            type: item.type === "dir" ? "directory" : "file",
        }));
    }

    public async fetchFileContent(filePath: string, ref?: string): Promise<string> {
        const defaultBranch = ref ?? (await this.fetchRepositoryDetail()).defaultBranch;
        try {
            const response = await this.requestJson<{
                content?: string;
                encoding?: string;
                type?: string;
            }>(`/repos/${this.owner}/${this.repo}/contents/${filePath}?ref=${encodeURIComponent(defaultBranch)}`);

            if (response.type === "dir") {
                throw new Error(`Path is a directory, not a file: ${filePath}`);
            }

            if (response.encoding === "base64" && response.content) {
                return Buffer.from(response.content, "base64").toString("utf-8");
            }

            return response.content ?? "";
        } catch (error) {
            if (typeof error === "object" && error !== null && (error as { status?: number }).status === 404) {
                throw new Error(`File not found: ${filePath}`);
            }
            throw error;
        }
    }

    private async fetchPullRequestInlineReviewCommentList(prIid: number): Promise<InlineReviewComment[]> {
        const reviewPath = `/repos/${this.owner}/${this.repo}/pulls/${prIid}/reviews`;
        const reviewList: Array<{
            id: number;
            comments_count?: number;
        }> = [];
        for (let page = 1; ; page++) {
            const data = await this.requestJson<typeof reviewList>(`${reviewPath}?page=${page}&limit=50`);
            reviewList.push(...data);
            if (data.length === 0) {
                break;
            }
        }

        const inlineReviewCommentList: InlineReviewComment[] = [];
        for (const review of reviewList) {
            if (review.comments_count === 0) {
                continue;
            }
            const path = `/repos/${this.owner}/${this.repo}/pulls/${prIid}/reviews/${review.id}/comments`;
            try {
                const data = await this.requestJson<
                    Array<{
                        id: number;
                        body?: string;
                        content?: string;
                        user?: { login?: string } | null;
                        created_at?: string;
                        in_reply_to?: number | null;
                        in_reply_to_id?: number | null;
                        path?: string | null;
                        line?: number | null;
                        original_line?: number | null;
                        position?: number | null;
                        original_position?: number | null;
                        new_position?: number | null;
                        old_position?: number | null;
                        side?: string | null;
                        pull_request_review_id?: number | null;
                    }>
                >(path);
                const commentBatch = Array.isArray(data) ? data : [];
                inlineReviewCommentList.push(
                    ...commentBatch.map((raw) => {
                        const line = raw.line ?? raw.new_position ?? raw.position ?? null;
                        const originalLine = raw.original_line ?? raw.old_position ?? raw.original_position ?? null;
                        return {
                            id: raw.id,
                            body: raw.body ?? raw.content ?? "",
                            author: raw.user?.login ?? "",
                            createdAt: raw.created_at ?? "",
                            inReplyToId: raw.in_reply_to ?? raw.in_reply_to_id ?? null,
                            path: raw.path ?? null,
                            line,
                            originalLine,
                            side: raw.side ?? ((line ?? 0) > 0 ? "RIGHT" : (originalLine ?? 0) > 0 ? "LEFT" : null),
                            reviewId: raw.pull_request_review_id ?? review.id,
                        };
                    }),
                );
            } catch (error) {
                if ((error as { status?: number }).status === 404) {
                    continue;
                }
                throw error;
            }
        }
        return inlineReviewCommentList;
    }

    private async submitPullRequestReview(prIid: number): Promise<void> {
        this.flushedInlineCommentList = [];
        if (this.reviewBuffer.length === 0) {
            return;
        }
        if (this.reviewBufferPrIid !== null && this.reviewBufferPrIid !== prIid) {
            this.reviewBuffer = [];
            this.reviewBufferPrIid = null;
            this.reviewBufferCommitId = null;
            this.reviewBufferSeq = 0;
            return;
        }

        const commitId = this.reviewBufferCommitId ?? (await this.fetchPullRequestVersion(prIid)).headSha;
        const expectedCount = this.reviewBuffer.length;

        const review = await this.requestJson<{ id: number }>(
            `/repos/${this.owner}/${this.repo}/pulls/${prIid}/reviews`,
            {
                method: "POST",
                body: JSON.stringify({
                    event: "COMMENT",
                    body: "",
                    commit_id: commitId,
                    comments: this.reviewBuffer.map((c) => ({
                        path: c.path,
                        body: c.body,
                        old_position: c.old_position,
                        new_position: c.new_position,
                    })),
                }),
            },
        );

        this.reviewBuffer = [];
        this.reviewBufferPrIid = null;
        this.reviewBufferCommitId = null;
        this.reviewBufferSeq = 0;

        const commentList = await this.requestJson<
            Array<{
                id: number;
                body: string;
                user: { login: string } | null;
                created_at: string;
            }>
        >(`/repos/${this.owner}/${this.repo}/pulls/${prIid}/reviews/${review.id}/comments`);
        if (!Array.isArray(commentList) || commentList.length < expectedCount) {
            throw new Error("Failed to save inline review comments");
        }
        this.flushedInlineCommentList = commentList.map((comment) => ({
            id: comment.id,
            body: comment.body,
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        }));
    }

    private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
        const url = this.buildUrl(`/api/v1${path}`);
        const response = await fetch(url, {
            ...init,
            headers: {
                "Content-Type": "application/json",
                Authorization: `token ${this.token}`,
                ...(init?.headers ?? {}),
            },
        });

        if (!response.ok) {
            const raw = (await response.text()).trim();
            const base = `${response.status} ${response.statusText}`.trim();
            let suffix = base;
            if (raw) {
                try {
                    const body = JSON.parse(raw) as { message?: string };
                    if (typeof body.message === "string" && body.message.trim() && body.message.trim() !== base) {
                        suffix = `${base} (${body.message.trim()})`;
                    }
                } catch {
                    if (raw !== base && raw !== String(response.status)) {
                        const snippet = raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
                        suffix = `${base} (${snippet})`;
                    }
                }
            }
            log(`request failed ${response.status} ${path}`, "Forgejo");
            const error = new Error(`Forgejo request failed ${path}: ${suffix}`);
            (error as Error & { status: number }).status = response.status;
            throw error;
        }

        const contentLength = response.headers.get("content-length");
        if (contentLength === "0" || response.status === 204) {
            return {} as T;
        }

        return (await response.json()) as T;
    }
}

function forgejoPermissionToLevel(permission: string): number {
    const forgejoPermissionToLevelMap: Record<string, number> = {
        none: 0,
        read: 1,
        write: 3,
        admin: 4,
        owner: 5,
    };
    return forgejoPermissionToLevelMap[permission] ?? 0;
}
