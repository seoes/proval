import type { AgentLoopEvent, LlmSender, ActivityTokenUsage } from "../llm/loop.js";
import type { GitProvider } from "../../git-provider/types.js";
import type { Workspace } from "../../git-provider/workspace.js";
import type { ReviewHandoff } from "./review/handoff.schema.js";
import type { ApprovalEvidence } from "./review/approval.js";
import type { ReviewUnit, SkippedFile } from "./review/plan.schema.js";

export type ReviewMeasureEvent =
    | { type: "phase-start"; phase: "setup" | "plan" | "sub" | "writing" | "finalize" }
    | { type: "phase-end"; phase: "setup" | "plan" | "sub" | "writing" | "finalize" }
    | { type: "sub-start"; index: number; total: number }
    | { type: "sub-end"; index: number; ok: boolean }
    | { type: "agent"; agent: string; event: AgentLoopEvent };

type PullRequestReviewParams = {
    provider: GitProvider;
    workspace: Workspace;
    llmSender: LlmSender;
    prIid: number;
    isInlineReview: boolean;
    language: string;
    userPrompt?: string | null;
    activityId: number;
    isFollowUpReview?: boolean;
    /** Head SHA of the last completed Proval review on this PR (follow-up compare base). */
    previousHeadSha?: string | null;
    /** Start SHA of that review, so triage can compare a rebased branch. Null for reviews before it was recorded. */
    previousStartSha?: string | null;
    /** Whether triage may change the review depth or skip it. It always runs and logs either way. */
    triageEnabled?: boolean;
    /** Whether to also build the artifacts, three HTML pages on the change: one on the product, one on the code, and one that lists every changed unit. Only a review of the whole pull request does. */
    artifactEnabled?: boolean;
    /** Collect approval evidence for the server's final decision. Does not approve the PR. */
    approvalEnabled?: boolean;
    /** Model provider cap on review units. Null leaves it to the planner. */
    reviewUnitCap?: number | null;
    /** Optional diagnostic event sink. Production calls omit it and keep their behavior. */
    onEvent?: (event: ReviewMeasureEvent) => void;
};

type PullRequestReplyParams = {
    provider: GitProvider;
    workspace: Workspace;
    llmSender: LlmSender;
    prIid: number;
    commentId: number;
    language: string;
    userPrompt?: string | null;
    activityId: number;
};

export type PullRequestReviewSubAgentResult = {
    index: number;
    total: number;
    reviewUnit: ReviewUnit;
    handoff: ReviewHandoff;
    inputToken: number;
    outputToken: number;
    cachedInputToken: number;
};

export type PullRequestReviewResult = ActivityTokenUsage & {
    reviewUnitList: ReviewUnit[];
    skippedFileList: SkippedFile[];
    subAgentList: PullRequestReviewSubAgentResult[];
    approvalEvidence: ApprovalEvidence | null;
};

export type PullRequestReview = (params: PullRequestReviewParams) => Promise<PullRequestReviewResult>;
export type PullRequestCommentReply = (params: PullRequestReplyParams) => Promise<ActivityTokenUsage>;
export type PullRequestInlineReviewReply = (
    params: PullRequestReplyParams & { inlineReviewId: string },
) => Promise<ActivityTokenUsage>;

export { runPullRequestReview } from "./review/index.js";
export { runPullRequestReply } from "./reply/index.js";
