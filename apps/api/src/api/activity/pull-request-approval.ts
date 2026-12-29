import { JobCanceledError } from "../../agent/llm/loop.js";
import {
    findApprovalHoldFindingIdList,
    findApprovalHoldReasonList,
    type ApprovalEvidence,
    type ApprovalHoldReason,
} from "../../agent/pull-request/review/approval.js";
import type { GitProvider } from "../../git-provider/types.js";
import { logAgent, logAgentError } from "../../util/log.js";
import type { ActivityService } from "./activity.service.js";

type ApprovalActivityService = Pick<
    ActivityService,
    "isCanceledOrFailed" | "updateApprovalStatus" | "findLastApprovedPullRequestReview"
>;

export async function settlePullRequestApproval(input: {
    provider: GitProvider;
    activityService: ApprovalActivityService;
    activityId: number;
    repositoryId: number;
    prIid: number;
    evidence: ApprovalEvidence;
}): Promise<void> {
    const { provider, activityService, activityId, repositoryId, prIid, evidence } = input;
    const label = `[PR #${prIid}] Approval`;
    const shortSha = evidence.reviewedHeadSha.slice(0, 12);
    const requestReason = evidence.approvalRequest?.reason ?? "";

    const logHeld = (reasonList: ApprovalHoldReason[]) => {
        const [primary, ...rest] = reasonList;
        const detail = [...rest, ...findApprovalHoldFindingIdList(evidence).map((id) => `finding=${id}`)];
        logAgent(activityId, `not approved: ${primary}${detail.length > 0 ? ` (${detail.join(", ")})` : ""}`, label);
    };

    const saveStatus = async (status: "approved" | "held") => {
        try {
            await activityService.updateApprovalStatus(activityId, status);
        } catch (error) {
            logAgentError(activityId, `failed to save approval status ${status}`, error, label);
        }
    };

    const tryUnapprove = async (message: string): Promise<boolean> => {
        try {
            await provider.unapprovePullRequest(prIid);
            logAgent(activityId, message, label);
            return true;
        } catch (error) {
            logAgentError(activityId, `revoke failed: ${message}`, error, label);
            return false;
        }
    };

    try {
        if (await activityService.isCanceledOrFailed(activityId)) throw new JobCanceledError();

        const reasonList = findApprovalHoldReasonList(evidence);
        let lastApproval: { id: number; headSha: string | null } | null = null;
        try {
            lastApproval = await activityService.findLastApprovedPullRequestReview(repositoryId, prIid);
        } catch (error) {
            logAgentError(activityId, "failed to look up previous approval", error, label);
            reasonList.push("previous_approval_failed");
        }
        if (lastApproval !== null) {
            const revoked = await tryUnapprove("revoked previous approval");
            if (!revoked && !reasonList.includes("previous_approval_failed")) {
                reasonList.push("previous_approval_failed");
            }
        }

        if (reasonList.length === 0) {
            try {
                const version = await provider.fetchPullRequestVersion(prIid);
                if (version.headSha !== evidence.reviewedHeadSha) reasonList.push("head_changed");
            } catch (error) {
                logAgentError(activityId, "failed to check current head before approval", error, label);
                reasonList.push("head_check_failed");
            }
        }

        if (reasonList.length > 0) {
            logHeld(reasonList);
            await saveStatus("held");
            return;
        }

        if (await activityService.isCanceledOrFailed(activityId)) throw new JobCanceledError();

        try {
            await activityService.updateApprovalStatus(activityId, "approved");
        } catch (error) {
            logAgentError(activityId, "failed to save approved status", error, label);
            await saveStatus("held");
            return;
        }

        logAgent(activityId, `approving head=${shortSha}… · reason=${requestReason}`, label);
        try {
            await provider.approvePullRequest(prIid, evidence.reviewedHeadSha);
        } catch (error) {
            logAgentError(activityId, `approve failed for head=${shortSha}…`, error, label);
            const revoked = await tryUnapprove("revoked approval after approve failure");
            if (revoked) {
                await saveStatus("held");
            } else {
                logAgentError(activityId, "approval status kept because cleanup revoke failed", undefined, label);
            }
            return;
        }

        let revokeReason: string | null = null;
        try {
            const version = await provider.fetchPullRequestVersion(prIid);
            if (version.headSha !== evidence.reviewedHeadSha) revokeReason = "head changed after approval";
        } catch (error) {
            logAgentError(activityId, "failed to check current head after approval", error, label);
            revokeReason = "head check failed after approval";
        }
        let cancelDetected = false;
        try {
            cancelDetected = await activityService.isCanceledOrFailed(activityId);
        } catch (error) {
            logAgentError(activityId, "failed to check cancellation after approval", error, label);
            revokeReason = "cancelation check failed after approval";
        }
        if (cancelDetected && revokeReason === null) revokeReason = "activity canceled after approval";

        if (revokeReason !== null) {
            const revoked = await tryUnapprove(`revoked approval because ${revokeReason}`);
            if (revoked) {
                await saveStatus("held");
            } else {
                logAgentError(activityId, "approval status kept because cleanup revoke failed", undefined, label);
            }
            if (cancelDetected) throw new JobCanceledError();
            return;
        }

        logAgent(activityId, `approved head=${shortSha}… · reason=${requestReason}`, label);
    } catch (error) {
        if (error instanceof JobCanceledError) throw error;
        logAgentError(activityId, "approval settlement failed", error, label);
    }
}
