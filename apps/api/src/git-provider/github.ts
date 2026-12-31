import { Octokit } from "@octokit/rest";
import {
    emojiList,
    type GitComment,
    type GitCommentTarget,
    type GitCodeSearchResult,
    type GitDiffMultiLine,
    type GitDiffSingleLine,
    type GitIssue,
    type GitIssueState,
    type GitRepositoryLabel,
    type GitPullRequest,
    type GitPullRequestInlineReview,
    type GitPullRequestState,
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
import {
    buildInlineReviewList,
    findInlineReviewById,
    resolveInlineReviewRootId,
    type InlineReviewComment,
} from "./inline-review.js";

export class GitHubProvider implements GitProvider {
    private readonly octokit: Octokit;

    constructor(
        octokit: Octokit,
        private readonly owner: string,
        private readonly repo: string,
        private readonly botUsername: string,
    ) {
        this.octokit = octokit;
    }

    public async fetchCurrentUser(): Promise<GitUser> {
        return { username: this.botUsername };
    }

    public async fetchUserPermission(identity: GitUserPermissionIdentity): Promise<number> {
        if (!("login" in identity) || !identity.login) {
            throw new Error("GitHub fetchUserPermission requires login");
        }

        try {
            const { data } = await this.octokit.repos.getCollaboratorPermissionLevel({
                owner: this.owner,
                repo: this.repo,
                username: identity.login,
            });
            return githubPermissionToLevel(data.permission);
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (status === 404) return 0;
            throw error;
        }
    }

    public async fetchRepositoryDetail(): Promise<GitRepository> {
        const { data: repository } = await this.octokit.repos.get({
            owner: this.owner,
            repo: this.repo,
        });

        return {
            id: repository.id,
            name: repository.name,
            description: repository.description,
            defaultBranch: repository.default_branch,
        };
    }

    public async fetchRepositoryPath(): Promise<string> {
        const { data: repository } = await this.octokit.repos.get({
            owner: this.owner,
            repo: this.repo,
        });
        const path = repository.full_name?.trim();
        if (!path) {
            throw new Error("GitHub repository path is missing");
        }
        return path;
    }

    public async fetchGitRepositoryUrl(): Promise<string> {
        return `https://github.com/${this.owner}/${this.repo}.git`;
    }

    public async fetchGitRepositoryAuthHeader(): Promise<string> {
        const auth = await this.octokit.auth({ type: "installation" });
        const token =
            typeof auth === "object" && auth !== null && "token" in auth && typeof auth.token === "string"
                ? auth.token
                : null;
        if (!token) {
            throw new Error("GitHub installation token is missing");
        }
        const basic = Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");
        return `Authorization: Basic ${basic}`;
    }

    public getPullRequestHeadFetchRef(prIid: number): string {
        return `refs/pull/${prIid}/head`;
    }

    public getBranchFetchRef(branch: string): string {
        return `refs/heads/${branch}`;
    }

    public async fetchPullRequestDetail(prNumber: number): Promise<GitPullRequest> {
        const { data: pr } = await this.octokit.pulls.get({
            owner: this.owner,
            repo: this.repo,
            pull_number: prNumber,
        });

        return {
            title: pr.title,
            description: pr.body,
            sourceBranch: pr.head.ref,
            targetBranch: pr.base.ref,
            author: pr.user?.login ?? "",
            state: this.mapPRState(pr.state, pr.merged),
        };
    }

    public async fetchPullRequestChangedFileCount(prNumber: number): Promise<number> {
        const { data: pr } = await this.octokit.pulls.get({
            owner: this.owner,
            repo: this.repo,
            pull_number: prNumber,
        });
        return pr.changed_files ?? 0;
    }

    public async fetchPullRequestCommentList(prNumber: number, options?: ListPaginationOptions): Promise<GitComment[]> {
        const mapComment = (comment: {
            id: number;
            body?: string | null;
            user?: { login?: string } | null;
            created_at: string;
        }): GitComment => ({
            id: comment.id,
            body: comment.body ?? "",
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        });

        if (options) {
            const { data } = await this.octokit.issues.listComments({
                owner: this.owner,
                repo: this.repo,
                issue_number: prNumber,
                page: options.page,
                per_page: options.limit,
            });
            const commentList = data.map(mapComment);
            commentList.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
            return commentList;
        }

        const commentList: GitComment[] = [];
        for (let page = 1; ; page++) {
            const response = await this.octokit.issues.listComments({
                owner: this.owner,
                repo: this.repo,
                issue_number: prNumber,
                page,
                per_page: 100,
            });
            commentList.push(...response.data.map(mapComment));
            if (!response.headers.link?.includes('rel="next"')) {
                break;
            }
        }
        commentList.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        return commentList;
    }

    public async fetchPullRequestComment(prNumber: number, commentId: number): Promise<GitComment> {
        const { data: comment } = await this.octokit.issues.getComment({
            owner: this.owner,
            repo: this.repo,
            comment_id: commentId,
        });
        return {
            id: comment.id,
            body: comment.body ?? "",
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        };
    }

    public async fetchPullRequestInlineReviewComment(prNumber: number, commentId: number): Promise<GitComment> {
        const { data: comment } = await this.octokit.pulls.getReviewComment({
            owner: this.owner,
            repo: this.repo,
            comment_id: commentId,
        });
        return {
            id: comment.id,
            body: comment.body ?? "",
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        };
    }

    public async fetchIssueComment(issueNumber: number, commentId: number): Promise<GitComment> {
        return this.fetchPullRequestComment(issueNumber, commentId);
    }

    public async fetchIssueDetail(issueNumber: number): Promise<GitIssue> {
        const { data: issue } = await this.octokit.issues.get({
            owner: this.owner,
            repo: this.repo,
            issue_number: issueNumber,
        });

        return {
            title: issue.title,
            description: issue.body ?? null,
            author: issue.user?.login ?? "",
            state: this.mapIssueState(issue.state, issue.locked ?? false),
            labels: issue.labels.map((label) => (typeof label === "string" ? label : (label.name ?? ""))),
        };
    }

    public async fetchRepositoryLabelList(): Promise<GitRepositoryLabel[]> {
        const labelList: GitRepositoryLabel[] = [];
        for (let page = 1; ; page++) {
            const response = await this.octokit.issues.listLabelsForRepo({
                owner: this.owner,
                repo: this.repo,
                page,
                per_page: 100,
            });
            labelList.push(
                ...response.data.map((label) => ({
                    name: label.name ?? "",
                    description: label.description?.trim() ? label.description : null,
                })),
            );
            if (response.data.length < 100) break;
        }
        return labelList;
    }

    public async addIssueLabel(issueNumber: number, label: string): Promise<void> {
        await this.octokit.issues.addLabels({
            owner: this.owner,
            repo: this.repo,
            issue_number: issueNumber,
            labels: [label],
        });
    }

    public async fetchIssueCommentList(issueNumber: number, options?: ListPaginationOptions): Promise<GitComment[]> {
        const mapComment = (comment: {
            id: number;
            body?: string | null;
            user?: { login?: string } | null;
            created_at: string;
        }): GitComment => ({
            id: comment.id,
            body: comment.body ?? "",
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        });

        if (options) {
            const { data } = await this.octokit.issues.listComments({
                owner: this.owner,
                repo: this.repo,
                issue_number: issueNumber,
                page: options.page,
                per_page: options.limit,
            });
            return data.map(mapComment);
        }

        const commentList: GitComment[] = [];
        for (let page = 1; ; page++) {
            const response = await this.octokit.issues.listComments({
                owner: this.owner,
                repo: this.repo,
                issue_number: issueNumber,
                page,
                per_page: 100,
            });
            commentList.push(...response.data.map(mapComment));
            if (!response.headers.link?.includes('rel="next"')) {
                break;
            }
        }
        return commentList;
    }

    public async createIssueComment(issueNumber: number, body: string): Promise<GitComment> {
        const { data: comment } = await this.octokit.issues.createComment({
            owner: this.owner,
            repo: this.repo,
            issue_number: issueNumber,
            body,
        });

        return {
            id: comment.id,
            body: comment.body ?? "",
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        };
    }

    public async searchIssueList(query: string): Promise<GitRelatedItem[]> {
        const { data } = await this.octokit.search.issuesAndPullRequests({
            q: `${query} repo:${this.owner}/${this.repo} is:issue`,
            per_page: 10,
        });

        return data.items.map((item) => ({
            number: item.number,
            title: item.title,
            description: item.body ?? null,
            state: item.state === "closed" ? "closed" : "opened",
            author: item.user?.login ?? "",
            url: item.html_url,
        }));
    }

    public async searchPullRequestList(query: string): Promise<GitRelatedItem[]> {
        const { data } = await this.octokit.search.issuesAndPullRequests({
            q: `${query} repo:${this.owner}/${this.repo} is:pr`,
            per_page: 10,
        });

        return data.items.map((item) => ({
            number: item.number,
            title: item.title,
            description: item.body ?? null,
            state: item.pull_request?.merged_at ? "merged" : item.state === "closed" ? "closed" : "opened",
            author: item.user?.login ?? "",
            url: item.html_url,
        }));
    }

    public async searchCodeList(query: string, ref: string): Promise<GitCodeSearchResult[]> {
        const { data } = await this.octokit.request("GET /search/code", {
            q: `${query} repo:${this.owner}/${this.repo}`,
            per_page: 10,
            headers: {
                accept: "application/vnd.github.text-match+json",
            },
        });

        return data.items.map((item: { path: string; text_matches?: Array<{ fragment?: string }> }) => ({
            path: item.path,
            ref,
            snippet: item.text_matches?.[0]?.fragment ?? "",
        }));
    }

    public isCodeSearchSupported(): boolean {
        return false;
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

    public async fetchPullRequestReviewerList(prNumber: number): Promise<string[]> {
        const { data: pr } = await this.octokit.pulls.get({
            owner: this.owner,
            repo: this.repo,
            pull_number: prNumber,
        });

        const reviewers: string[] = [];

        if (pr.requested_reviewers) {
            reviewers.push(...pr.requested_reviewers.map((r) => r.login));
        }

        if (pr.requested_teams) {
            reviewers.push(...pr.requested_teams.map((t) => t.slug));
        }

        return reviewers;
    }

    public async fetchDirectoryTree(filePath: string, ref: string, recursive?: boolean): Promise<GitTree[]> {
        if (recursive) {
            const { data: tree } = await this.octokit.git.getTree({
                owner: this.owner,
                repo: this.repo,
                tree_sha: ref,
                recursive: "true",
            });

            const prefix = filePath ? `${filePath}/` : "";
            const filtered = tree.tree.filter((node) => node.path?.startsWith(prefix));

            return filtered.map((node) => {
                const path = node.path ?? "";
                return {
                    name: path.split("/").pop() ?? path,
                    path,
                    type: node.type === "tree" ? "directory" : "file",
                };
            });
        }

        const { data } = await this.octokit.repos.getContent({
            owner: this.owner,
            repo: this.repo,
            path: filePath,
            ref,
        });

        if (!Array.isArray(data)) {
            return [];
        }

        return data.map((item) => ({
            name: item.name,
            path: item.path,
            type: item.type === "dir" ? "directory" : "file",
        }));
    }

    public async fetchFileContent(filePath: string, ref?: string): Promise<string> {
        try {
            const { data } = await this.octokit.repos.getContent({
                owner: this.owner,
                repo: this.repo,
                path: filePath,
                ref,
            });

            if (Array.isArray(data)) {
                throw new Error(`Path is a directory, not a file: ${filePath}`);
            }

            if ("content" in data) {
                return Buffer.from(data.content, "base64").toString("utf-8");
            }

            throw new Error(`Failed to fetch file content: ${filePath}`);
        } catch (error) {
            if (
                typeof error === "object" &&
                error !== null &&
                ((error as { status?: number }).status === 404 ||
                    (error as { response?: { status?: number } }).response?.status === 404)
            ) {
                throw new Error(`File not found: ${filePath}`);
            }
            throw error;
        }
    }

    public async createPullRequestComment(prNumber: number, body: string): Promise<GitComment> {
        return this.createIssueComment(prNumber, body);
    }

    public async deleteComment(target: GitCommentTarget): Promise<void> {
        const params = { owner: this.owner, repo: this.repo, comment_id: target.commentId };
        if (target.type === "inline_review_comment") {
            await this.octokit.pulls.deleteReviewComment(params);
        } else {
            await this.octokit.issues.deleteComment(params);
        }
    }

    public takeFlushedInlineCommentList(): GitComment[] {
        return [];
    }

    public async uploadArtifact(prNumber: number, name: string, html: string): Promise<void> {
        // The endpoint is in public preview, so octokit has no typed method for it yet.
        await this.octokit.request("PUT /repos/{owner}/{repo}/pulls/{pull_number}/artifacts/{identifier}", {
            owner: this.owner,
            repo: this.repo,
            pull_number: prNumber,
            identifier: name,
            type: "embedded_html",
            body: html,
            headers: { "x-github-api-version": "2026-03-10" },
        });
    }

    public async fetchPullRequestInlineReviewList(
        prNumber: number,
        options?: ListPaginationOptions,
    ): Promise<GitPullRequestInlineReview[]> {
        const inlineReviewList = buildInlineReviewList(await this.fetchPullRequestInlineReviewCommentList(prNumber));
        if (!options) {
            return inlineReviewList;
        }
        const start = (options.page - 1) * options.limit;
        return inlineReviewList.slice(start, start + options.limit);
    }

    public async fetchPullRequestInlineReview(
        prNumber: number,
        inlineReviewId: string,
    ): Promise<GitPullRequestInlineReview> {
        const inlineReviewList = await this.fetchPullRequestInlineReviewList(prNumber);
        const review = findInlineReviewById(inlineReviewList, inlineReviewId);
        if (!review) {
            throw new Error(`Inline review not found: ${inlineReviewId}`);
        }
        return review;
    }

    public async replyToPullRequestInlineReview(
        prNumber: number,
        inlineReviewId: string,
        body: string,
    ): Promise<GitComment> {
        const inlineReviewCommentList = await this.fetchPullRequestInlineReviewCommentList(prNumber);
        const rootId = resolveInlineReviewRootId(Number(inlineReviewId), inlineReviewCommentList);

        const { data: comment } = await this.octokit.pulls.createReplyForReviewComment({
            owner: this.owner,
            repo: this.repo,
            pull_number: prNumber,
            comment_id: rootId,
            body,
        });

        return {
            id: comment.id,
            body: comment.body ?? "",
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        };
    }

    public async fetchPullRequestVersion(prNumber: number): Promise<GitPullRequestVersion> {
        const { data: pr } = await this.octokit.pulls.get({
            owner: this.owner,
            repo: this.repo,
            pull_number: prNumber,
        });

        const headSha = pr.head.sha;
        const baseSha = pr.base.sha;
        let startSha = baseSha;
        try {
            const { data } = await this.octokit.repos.compareCommitsWithBasehead({
                owner: this.owner,
                repo: this.repo,
                basehead: `${baseSha}...${headSha}`,
            });
            if (data.merge_base_commit?.sha) {
                startSha = data.merge_base_commit.sha;
            }
        } catch {
            startSha = baseSha;
        }

        return { headSha, baseSha, startSha };
    }

    public async createCommentToSingleLine(
        prNumber: number,
        body: string,
        position: GitDiffSingleLine,
    ): Promise<GitComment> {
        if (position.newLine === undefined && position.oldLine === undefined) {
            throw new Error("Either newLine or oldLine is required.");
        }

        const side = position.newLine !== undefined ? "RIGHT" : "LEFT";
        const line = position.newLine ?? position.oldLine;
        if (line === undefined) {
            throw new Error("Either newLine or oldLine is required.");
        }
        const path = side === "LEFT" && position.oldPath !== position.newPath ? position.oldPath : position.newPath;

        try {
            const { data: comment } = await this.octokit.pulls.createReviewComment({
                owner: this.owner,
                repo: this.repo,
                pull_number: prNumber,
                body,
                commit_id: position.headSha,
                path,
                line,
                side,
            });

            return {
                id: comment.id,
                body: comment.body ?? "",
                author: comment.user?.login ?? "",
                createdAt: comment.created_at,
            };
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            if (message.toLowerCase().includes("could not be resolved")) {
                throw new Error(
                    `${message} Re-check get_file_diff and anchor to a line inside a diff hunk, or put the finding in the summary.`,
                );
            }
            throw error;
        }
    }

    public async createCommentToMultiLine(
        prNumber: number,
        body: string,
        position: GitDiffMultiLine,
    ): Promise<GitComment> {
        const { data: comment } = await this.octokit.pulls.createReviewComment({
            owner: this.owner,
            repo: this.repo,
            pull_number: prNumber,
            body,
            commit_id: position.headSha,
            path: position.newPath,
            start_line: position.start.type === "new" ? position.start.newLine : position.start.oldLine,
            start_side: position.start.type === "new" ? "RIGHT" : "LEFT",
            line: position.end.type === "new" ? position.end.newLine : position.end.oldLine,
            side: position.end.type === "new" ? "RIGHT" : "LEFT",
        });

        return {
            id: comment.id,
            body: comment.body ?? "",
            author: comment.user?.login ?? "",
            createdAt: comment.created_at,
        };
    }

    public async approvePullRequest(prNumber: number, headSha: string): Promise<void> {
        await this.octokit.pulls.createReview({
            owner: this.owner,
            repo: this.repo,
            pull_number: prNumber,
            event: "APPROVE",
            commit_id: headSha,
        });
    }

    public async unapprovePullRequest(prNumber: number): Promise<void> {
        const pullReviewList: Array<{ id: number; state: string; user?: { login?: string } | null }> = [];
        for (let page = 1; ; page++) {
            const response = await this.octokit.pulls.listReviews({
                owner: this.owner,
                repo: this.repo,
                pull_number: prNumber,
                page,
                per_page: 100,
            });
            pullReviewList.push(...response.data);
            if (!response.headers.link?.includes('rel="next"')) {
                break;
            }
        }

        const bot = (await this.fetchCurrentUser()).username.toLowerCase();
        const botReviewList = pullReviewList.filter(
            (r) => r.state === "APPROVED" && typeof r.user?.login === "string" && r.user.login.toLowerCase() === bot,
        );

        for (const review of botReviewList) {
            await this.octokit.pulls.dismissReview({
                owner: this.owner,
                repo: this.repo,
                pull_number: prNumber,
                review_id: review.id,
                message: "Dismissed by bot",
            });
        }
    }

    public async assignPullRequestReviewer(prNumber: number): Promise<void> {
        const user = await this.fetchCurrentUser();

        await this.octokit.pulls.requestReviewers({
            owner: this.owner,
            repo: this.repo,
            pull_number: prNumber,
            reviewers: [user.username],
        });
    }

    public async addEmoji(target: GitEmojiTarget, emoji: GitEmoji): Promise<void> {
        const content = emojiList[emoji]?.github;
        if (!content) return;

        const base = { owner: this.owner, repo: this.repo, content };

        try {
            switch (target.type) {
                case "pull_request":
                    await this.octokit.reactions.createForIssue({ ...base, issue_number: target.prIid });
                    break;
                case "issue":
                    await this.octokit.reactions.createForIssue({ ...base, issue_number: target.issueIid });
                    break;
                case "pull_request_comment":
                    await this.octokit.reactions.createForIssueComment({ ...base, comment_id: target.commentId });
                    break;
                case "issue_comment":
                    await this.octokit.reactions.createForIssueComment({ ...base, comment_id: target.commentId });
                    break;
                case "inline_review_comment":
                    await this.octokit.reactions.createForPullRequestReviewComment({
                        ...base,
                        comment_id: target.commentId,
                    });
                    break;
            }
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (status === 404 || status === 422) return;
            throw error;
        }
    }

    public async removeEmoji(target: GitEmojiTarget, emoji: GitEmoji): Promise<void> {
        const content = emojiList[emoji]?.github;
        if (!content) return;

        const base = { owner: this.owner, repo: this.repo };
        const bot = this.botUsername;

        type ExistingEmoji = { id: number; user?: { login?: string } | null; content?: string };
        let existingEmojiList: ExistingEmoji[] = [];

        try {
            switch (target.type) {
                case "pull_request": {
                    const { data } = await this.octokit.reactions.listForIssue({
                        ...base,
                        issue_number: target.prIid,
                    });
                    existingEmojiList = data;
                    break;
                }
                case "issue": {
                    const { data } = await this.octokit.reactions.listForIssue({
                        ...base,
                        issue_number: target.issueIid,
                    });
                    existingEmojiList = data;
                    break;
                }
                case "pull_request_comment":
                case "issue_comment": {
                    const { data } = await this.octokit.reactions.listForIssueComment({
                        ...base,
                        comment_id: target.commentId,
                    });
                    existingEmojiList = data;
                    break;
                }
                case "inline_review_comment": {
                    const { data } = await this.octokit.reactions.listForPullRequestReviewComment({
                        ...base,
                        comment_id: target.commentId,
                    });
                    existingEmojiList = data;
                    break;
                }
            }
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (status === 404) return;
            throw error;
        }

        const matched = existingEmojiList.find((row) => row.user?.login === bot && row.content === content);
        if (!matched) return;

        try {
            switch (target.type) {
                case "pull_request":
                    await this.octokit.reactions.deleteForIssue({
                        ...base,
                        issue_number: target.prIid,
                        reaction_id: matched.id,
                    });
                    break;
                case "issue":
                    await this.octokit.reactions.deleteForIssue({
                        ...base,
                        issue_number: target.issueIid,
                        reaction_id: matched.id,
                    });
                    break;
                case "pull_request_comment":
                case "issue_comment":
                    await this.octokit.reactions.deleteForIssueComment({
                        ...base,
                        comment_id: target.commentId,
                        reaction_id: matched.id,
                    });
                    break;
                case "inline_review_comment":
                    await this.octokit.reactions.deleteForPullRequestComment({
                        ...base,
                        comment_id: target.commentId,
                        reaction_id: matched.id,
                    });
                    break;
            }
        } catch (error) {
            const status = (error as { status?: number }).status;
            if (status === 404) return;
            throw error;
        }
    }

    public async fetchRepositoryList(): Promise<GitRepositoryListItem[]> {
        const { data: repos } = await this.octokit.repos.listForAuthenticatedUser({
            per_page: 100,
        });

        return repos.map((repo) => ({
            id: repo.id,
            name: repo.name,
            fullName: repo.full_name,
            description: repo.description,
            defaultBranch: repo.default_branch ?? "main",
        }));
    }

    private async fetchPullRequestInlineReviewCommentList(prNumber: number): Promise<InlineReviewComment[]> {
        const inlineReviewCommentList: InlineReviewComment[] = [];
        for (let page = 1; ; page++) {
            const response = await this.octokit.pulls.listReviewComments({
                owner: this.owner,
                repo: this.repo,
                pull_number: prNumber,
                page,
                per_page: 100,
            });
            inlineReviewCommentList.push(
                ...response.data.map((comment) => ({
                    id: comment.id,
                    body: comment.body ?? "",
                    author: comment.user?.login ?? "",
                    createdAt: comment.created_at,
                    inReplyToId: comment.in_reply_to_id ?? null,
                    path: comment.path ?? null,
                    line: comment.line,
                    originalLine: comment.original_line,
                    startLine: comment.start_line,
                    side: comment.side,
                    startSide: comment.start_side,
                })),
            );
            if (!response.headers.link?.includes('rel="next"')) {
                break;
            }
        }
        return inlineReviewCommentList;
    }

    private mapPRState(state: string, merged: boolean | null): GitPullRequestState {
        if (merged) return "merged";
        if (state === "open") return "opened";
        return "closed";
    }

    private mapIssueState(state: string, locked: boolean): GitIssueState {
        if (locked) return "locked";
        if (state === "closed") return "closed";
        return "opened";
    }
}

function githubPermissionToLevel(permission: string): number {
    const githubPermissionToLevelMap: Record<string, number> = {
        none: 0,
        pull: 1,
        read: 1,
        triage: 2,
        push: 3,
        write: 3,
        maintain: 4,
        admin: 5,
    };
    return githubPermissionToLevelMap[permission] ?? 0;
}
