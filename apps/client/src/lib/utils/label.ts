import type { BadgeVariant } from "$lib/components/atom/Badge.svelte";
import type { ActivityResponse, LlmApiProvider, PrReviewOnPush, RepositoryProvider } from "@proval/types";

export type OptionBadge = { variant: BadgeVariant; label: string };

export function replyOptionBadge(label: string, enabled: boolean, mentionOnly: boolean): OptionBadge | null {
    if (!enabled) return null;
    const suffix = mentionOnly ? " (Mentioned Only)" : "";
    return {
        variant: mentionOnly ? "warning" : "success",
        label: `${label}${suffix}`,
    };
}

const providerLabelList: Record<RepositoryProvider, string> = {
    gitlab: "GitLab",
    github: "GitHub",
    forgejo: "Forgejo",
};

export function providerLabel(provider: RepositoryProvider): string {
    return providerLabelList[provider] ?? provider;
}

const modelProviderLabelList: Record<LlmApiProvider, string> = {
    openai: "OpenAI",
    openai_responses: "OpenAI Responses",
    anthropic: "Anthropic",
};

export function modelProviderLabel(provider: LlmApiProvider | string): string {
    return modelProviderLabelList[provider as LlmApiProvider] ?? provider;
}

const activityTypeLabelList: Record<ActivityResponse["type"], string> = {
    pr_review: "PR Review",
    pr_reply: "PR Reply",
    issue_open: "Issue Open",
    issue_reply: "Issue Reply",
};

export function activityTypeLabel(type: ActivityResponse["type"]): string {
    return activityTypeLabelList[type] ?? type;
}

export function activityStatusBadge(status: ActivityResponse["status"]): OptionBadge {
    if (status === "queued") return { variant: "warning", label: "Queued" };
    if (status === "completed") return { variant: "success", label: "Completed" };
    if (status === "failed") return { variant: "danger", label: "Failed" };
    if (status === "canceled") return { variant: "neutral", label: "Canceled" };
    return { variant: "primary", label: "Started" };
}

export function activityTargetLabel(type: ActivityResponse["type"], targetIid: number): string {
    if (type === "pr_review" || type === "pr_reply") return `!${targetIid}`;
    return `#${targetIid}`;
}

export function activityModelLabel(activity: Pick<ActivityResponse, "modelName" | "reasoningEffort">): string {
    return `${activity.modelName} (${activity.reasoningEffort ?? "Default"})`;
}

const autoApprovalNotice =
    "Pull requests are not approved automatically after fixes. Set Auto Review to Every push to change this";

export function approvalNotice(isApprovalEnabled: boolean, reviewOnPush: PrReviewOnPush): string | null {
    if (!isApprovalEnabled || reviewOnPush === "on_every_push") return null;
    return autoApprovalNotice;
}

export function approvalStatusBadge(activity: Pick<ActivityResponse, "status" | "approvalStatus">): OptionBadge | null {
    if (!activity.approvalStatus || activity.status === "queued" || activity.status === "started") return null;
    if (activity.approvalStatus === "approved") return { variant: "success", label: "Approved" };
    return { variant: "warning", label: "Approval held" };
}

export function truncateUrl(url: string, max = 40): string {
    if (url.length <= max) return url;
    return `${url.slice(0, max)}…`;
}
