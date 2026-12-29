import type { ActivityService } from "../api/activity/activity.service.js";
import type { GitProvider } from "../git-provider/types.js";
import { log, logError } from "../util/log.js";

export async function revokePreviousApproval(input: {
    repositoryId: number;
    targetIid: number;
    label: "Github" | "GitLab" | "Forgejo";
    activityService: Pick<ActivityService, "findLastApprovedPullRequestReview">;
    createProvider: () => GitProvider | Promise<GitProvider>;
}): Promise<boolean> {
    try {
        const lastApproval = await input.activityService.findLastApprovedPullRequestReview(
            input.repositoryId,
            input.targetIid,
        );
        if (!lastApproval) return true;

        const provider = await input.createProvider();
        if (lastApproval.headSha) {
            const current = await provider.fetchPullRequestVersion(input.targetIid);
            if (current.headSha === lastApproval.headSha) return true;
        }

        await provider.unapprovePullRequest(input.targetIid);
        log(`Revoked previous approval for PR #${input.targetIid}`, input.label);
        return true;
    } catch (error) {
        logError(`Failed to revoke previous approval for PR #${input.targetIid}`, error, input.label);
        return false;
    }
}
