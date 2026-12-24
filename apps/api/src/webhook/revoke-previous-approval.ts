import { ActivityService } from "../api/activity/activity.service.js";
import type { GitProvider } from "../git-provider/types.js";
import { log, logError } from "../util/log.js";

export async function revokePreviousApproval(input: {
    repositoryId: number;
    targetIid: number;
    headSha: string | undefined;
    label: "Github" | "GitLab" | "Forgejo";
    createProvider: () => GitProvider | Promise<GitProvider>;
}): Promise<void> {
    try {
        const lastApproval = await new ActivityService().findLastApprovedPullRequestReview(
            input.repositoryId,
            input.targetIid,
        );
        if (!lastApproval) return;
        if (input.headSha && lastApproval.headSha && input.headSha === lastApproval.headSha) return;

        const provider = await input.createProvider();
        await provider.unapprovePullRequest(input.targetIid);
        log(`Revoked previous approval for PR #${input.targetIid}`, input.label);
    } catch (error) {
        logError(`Failed to revoke previous approval for PR #${input.targetIid}`, error, input.label);
    }
}
