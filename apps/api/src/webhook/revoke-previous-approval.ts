import { ActivityService } from "../api/activity/activity.service.js";
import type { GitProvider } from "../git-provider/types.js";
import { log, logError } from "../util/log.js";

export async function revokePreviousApproval(input: {
    repositoryId: number;
    targetIid: number;
    label: "Github" | "GitLab" | "Forgejo";
    createProvider: () => GitProvider | Promise<GitProvider>;
}): Promise<void> {
    try {
        const lastApproval = await new ActivityService().findLastApprovedPullRequestReview(
            input.repositoryId,
            input.targetIid,
        );
        if (!lastApproval) return;

        const provider = await input.createProvider();
        if (lastApproval.headSha) {
            const current = await provider.fetchPullRequestVersion(input.targetIid);
            if (current.headSha === lastApproval.headSha) return;
        }

        await provider.unapprovePullRequest(input.targetIid);
        log(`Revoked previous approval for PR #${input.targetIid}`, input.label);
    } catch (error) {
        logError(`Failed to revoke previous approval for PR #${input.targetIid}`, error, input.label);
        // Do not block the webhook: the review must still run. Settlement retries
        // revocation when approval is enabled, and fails closed as previous_approval_failed.
    }
}
