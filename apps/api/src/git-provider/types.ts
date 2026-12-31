export type ListPaginationOptions = { page: number; limit: number };

export interface GitPullRequest {
    title: string;
    description: string | null;
    sourceBranch: string;
    targetBranch: string;
    author: string;
    state: GitPullRequestState;
}

export type GitPullRequestState = "opened" | "closed" | "merged" | "locked";

export interface GitIssue {
    title: string;
    description: string | null;
    author: string;
    state: GitIssueState;
    labels: string[];
}

export type GitIssueState = "opened" | "closed" | "locked";

export interface GitRepositoryLabel {
    name: string;
    description: string | null;
}

export interface GitRepository {
    id: number;
    name: string;
    description: string | null;
    defaultBranch: string;
}

export interface GitRelatedItem {
    number: number;
    title: string;
    description: string | null;
    state: "opened" | "closed" | "merged";
    author: string;
    url: string;
}

export interface GitCodeSearchResult {
    path: string;
    ref: string;
    snippet: string;
    line?: number;
}

// git diff
export interface GitChangedFile {
    oldPath: string;
    newPath: string;
    newFile: boolean;
    renamedFile: boolean;
    deletedFile: boolean;
}

export interface GitDiff {
    oldPath: string;
    newPath: string;
    newFile: boolean;
    renamedFile: boolean;
    deletedFile: boolean;
    diff: string;
}

export interface GitDiffBase {
    baseSha: string;
    headSha: string;
    startSha: string;
    oldPath: string;
    newPath: string;
}

export interface GitDiffSingleLine extends GitDiffBase {
    /** Line on the new file side (added/changed lines). */
    newLine?: number;
    /** Line on the old file side (deletions / old side of diff). */
    oldLine?: number;
}

export interface GitDiffMultiLine extends GitDiffBase {
    start: GitDiffLine;
    end: GitDiffLine;
}

export interface GitDiffLine {
    type: "old" | "new";
    oldLine?: number;
    newLine?: number;
}

export interface GitPullRequestVersion {
    /** PR branch tip. Checkout and file lookup. */
    headSha: string;
    /** Tip of the branch this PR merges into. */
    baseSha: string;
    /** Merge-base of head and base. The branch point. */
    startSha: string;
}

export interface GitComment {
    id: number;
    body: string;
    author: string;
    createdAt: string;
}

export interface GitPullRequestInlineReview {
    id: string;
    path: string;
    oldPath?: string;
    start: GitDiffLine;
    end: GitDiffLine;
    createdAt: string;
    isResolved: boolean;
    commentList: GitComment[];
}

// commit
export interface GitCommit {
    id: string;
    message: string;
    author: string;
    createdAt: string;
}

// file content
export interface GitFile {
    path: string;
    content: string;
}

export interface GitTree {
    name: string;
    path: string;
    type: "file" | "directory";
}

// TODO: code review on specific line
// export interface GitCodeReview {}

export interface GitUser {
    username: string;
}

export type GitUserPermissionIdentity = { login: string } | { userId: number };

export interface GitRepositoryListItem {
    id: number;
    name: string;
    fullName: string;
    description: string | null;
    defaultBranch: string;
}

export const emojiList = {
    "👀": { github: "eyes", gitlab: "eyes", forgejo: "eyes" },
    "👍": { github: "+1", gitlab: "thumbsup", forgejo: "+1" },
    "👎": { github: "-1", gitlab: "thumbsdown", forgejo: "-1" },
    "😄": { github: "laugh", gitlab: "smile", forgejo: "laugh" },
    "❤️": { github: "heart", gitlab: "heart", forgejo: "heart" },
    "🎉": { github: "hooray", gitlab: "tada", forgejo: "hooray" },
    "🚀": { github: "rocket", gitlab: "rocket", forgejo: "rocket" },
} as const;

export type GitEmoji = keyof typeof emojiList;

export type GitEmojiTarget =
    | { type: "pull_request"; prIid: number }
    | { type: "issue"; issueIid: number }
    | { type: "pull_request_comment"; prIid: number; commentId: number }
    | { type: "issue_comment"; issueIid: number; commentId: number }
    | { type: "inline_review_comment"; prIid: number; commentId: number };

export type GitCommentTarget = Extract<GitEmojiTarget, { commentId: number }>;

export interface GitProvider {
    fetchCurrentUser(): Promise<GitUser>;
    fetchRepositoryDetail(): Promise<GitRepository>;
    fetchPullRequestDetail(prIid: number): Promise<GitPullRequest>;
    /** Files-changed count for the PR. Metadata only, no patches. */
    fetchPullRequestChangedFileCount(prIid: number): Promise<number>;
    fetchUserPermission(identity: GitUserPermissionIdentity): Promise<number>;

    // Pull Request conversation comment (PR timeline / issue_comment)
    fetchPullRequestComment(prIid: number, commentId: number): Promise<GitComment>;
    fetchPullRequestCommentList(prIid: number, options?: ListPaginationOptions): Promise<GitComment[]>;

    // Pull Request inline review
    fetchPullRequestInlineReview(prIid: number, inlineReviewId: string): Promise<GitPullRequestInlineReview>;
    fetchPullRequestInlineReviewList(
        prIid: number,
        options?: ListPaginationOptions,
    ): Promise<GitPullRequestInlineReview[]>;
    fetchPullRequestInlineReviewComment(prIid: number, commentId: number): Promise<GitComment>;
    replyToPullRequestInlineReview(prIid: number, inlineReviewId: string, body: string): Promise<GitComment>;

    fetchPullRequestReviewerList(prIid: number): Promise<string[]>;
    fetchIssueDetail(issueIid: number): Promise<GitIssue>;
    fetchRepositoryLabelList(): Promise<GitRepositoryLabel[]>;
    addIssueLabel(issueIid: number, label: string): Promise<void>;

    // Issue Comment
    fetchIssueComment(issueIid: number, commentId: number): Promise<GitComment>;
    fetchIssueCommentList(issueIid: number, options?: ListPaginationOptions): Promise<GitComment[]>;
    createIssueComment(issueIid: number, body: string): Promise<GitComment>;
    searchIssueList(query: string): Promise<GitRelatedItem[]>;
    searchPullRequestList(query: string): Promise<GitRelatedItem[]>;
    searchCodeList(query: string, ref: string): Promise<GitCodeSearchResult[]>;
    searchLineByKeyword(keyword: string, filePath: string, ref: string): Promise<GitCodeSearchResult[]>;
    isCodeSearchSupported(): boolean;

    fetchDirectoryTree(filePath: string, ref: string, recursive?: boolean): Promise<GitTree[]>;
    /** Read file at ref (branch name or commit SHA). Omit ref only when no MR context. */
    fetchFileContent(filePath: string, ref?: string): Promise<string>;
    createPullRequestComment(prIid: number, body: string): Promise<GitComment>;
    deleteComment(target: GitCommentTarget): Promise<void>;
    takeFlushedInlineCommentList(): GitComment[];
    /** Attach an HTML page to the pull request. The same name replaces the earlier page. Only GitHub supports it. */
    uploadArtifact?(prIid: number, name: string, html: string): Promise<void>;

    fetchPullRequestVersion(prIid: number): Promise<GitPullRequestVersion>;
    createCommentToSingleLine(prIid: number, body: string, position: GitDiffSingleLine): Promise<GitComment>;
    createCommentToMultiLine(prIid: number, body: string, position: GitDiffMultiLine): Promise<GitComment>;
    approvePullRequest(prIid: number, headSha: string): Promise<void>;
    unapprovePullRequest(prIid: number): Promise<void>;
    assignPullRequestReviewer(prIid: number): Promise<void>;
    fetchRepositoryList(): Promise<GitRepositoryListItem[]>;
    fetchRepositoryPath(): Promise<string>;
    fetchGitRepositoryUrl(): Promise<string>;
    fetchGitRepositoryAuthHeader(): Promise<string>;
    getPullRequestHeadFetchRef(prIid: number): string;
    getBranchFetchRef(branch: string): string;
    addEmoji(target: GitEmojiTarget, emoji: GitEmoji): Promise<void>;
    removeEmoji(target: GitEmojiTarget, emoji: GitEmoji): Promise<void>;
}
