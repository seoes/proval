import type { Competitor } from "../competitorList";

export default {
    name: "GitLab Duo Code Review",
    category: "ai-review",
    title: "Self-Hosted GitLab Duo Code Review Alternative | Proval",
    description:
        "GitLab Duo Code Review works only in GitLab and bills credits. Proval is a free reviewer you self-host with your own model on GitLab, GitHub, and Forgejo.",
    heroLead: "The GitLab Duo Code Review alternative you host yourself",
    intro: "Proval reviews merge requests with a summary and inline comments, like both of GitLab's review engines, the single-pass review and the agentic Code Review Flow. It runs as one container you host, uses a model you choose, and also reviews GitHub and Forgejo pull requests, while GitLab Duo works only inside GitLab.",
    verdict:
        "Proval is for teams that want to host the reviewer without a GitLab subscription, pick a model per repository, or review code outside GitLab on GitHub and Forgejo. GitLab Duo Code Review is for teams whose code already lives in GitLab and want review built into the merge request, with the single-pass review on Duo Enterprise or the agentic Flow metered by GitLab Credits.",
    ogSubtitle: "Self-hosted GitLab Duo Code Review alternative with your own model.",
    summary: {
        pricing: "$1 per GitLab Credit",
        pullRequest: true,
        issue: false,
        dataOwnership: false,
        ownModel: true,
        openSource: false,
        gitProviderList: ["gitlab"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "$1 per GitLab Credit on demand, or Duo Enterprise seats",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Meter",
                    competitor: "Included credits, shared pool, then on demand",
                    proval: "No seats or credits. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "GitLab.com, Self-Managed, or Dedicated with a paid plan",
                    proval: "Self-hosted with Docker Compose",
                },
                { label: "Self-host without a contract", competitor: false, proval: true },
                {
                    label: "Model",
                    competitor: "Flow allows self-hosted models. Non-agentic needs Enterprise",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "GitLab, then Claude, Codestral, Gemini, or OpenAI",
                    proval: "Only the model endpoint you configure",
                },
                {
                    label: "Source code",
                    competitor: "Proprietary. GitLab CE is MIT, a separate project",
                    proval: "Open source",
                },
            ],
        },
        {
            title: "Platform lock-in",
            rowList: [
                { label: "Reviews GitLab merge requests", competitor: true, proval: true },
                { label: "Reviews GitHub pull requests", competitor: false, proval: true },
                { label: "Reviews Forgejo, Gitea, Codeberg", competitor: false, proval: true },
                { label: "Model choice scope", competitor: "Instance or group setting", proval: "Per repository" },
            ],
        },
        {
            title: "Pull request review",
            rowList: [
                { label: "Agentic, multi-step review", competitor: true, proval: false },
                { label: "Cross-file and repository context", competitor: "Flow only", proval: false },
                { label: "Review summary and inline comments", competitor: true, proval: true },
                { label: "Replies in review threads", competitor: "Flow follow-up reviews", proval: true },
                { label: "Review on a trigger comment", competitor: "@GitLabDuo", proval: "@proval review" },
                {
                    label: "Skip drafts, filter target branches",
                    competitor: "Branch rules in YAML. Draft skipping not documented",
                    proval: true,
                },
                {
                    label: "Approve or request changes",
                    competitor: "Beta in the Flow",
                    proval: "Optional approval, no change requests",
                },
                { label: "Review levels and sessions", competitor: "Lite and Standard in the Flow", proval: false },
                {
                    label: "Configuration",
                    competitor: ".gitlab/duo YAML instruction files",
                    proval: "Repository settings in the dashboard",
                },
                { label: "Comment on new issues", competitor: false, proval: true },
            ],
        },
        {
            title: "Automation and safeguards",
            rowList: [
                { label: "Automatic reviews on new commits", competitor: true, proval: true },
                { label: "REST API trigger", competitor: "Experimental in the Flow", proval: false },
                {
                    label: "Automated review exclusions",
                    competitor: "Branch and author rules in YAML",
                    proval: "Drafts and target branches",
                },
                { label: "Secret detection before the model", competitor: "Gitleaks pre-scan", proval: false },
            ],
        },
    ],
    shortfallLead:
        "GitLab Duo Code Review is built into the merge request, and the agentic Flow reads more of the repository than Proval does. Here is where the two engines are strongest, and where Proval still fits.",
    shortfallList: [
        {
            title: "Built into GitLab",
            body: "Both engines start from a merge request in GitLab, with no bot or webhook to set up. Proval is a container you deploy and connect to your Git provider.",
        },
        {
            title: "Agentic Code Review Flow",
            body: "The Flow explores more of the codebase, reasons in several steps, and can run as a CI/CD job. Proval reads the pull request in one review per trigger.",
        },
        {
            title: "Follow-ups and approvals",
            body: "The Flow reads earlier Duo threads on follow-up reviews and can approve or request changes in beta. Proval replies in threads and can approve pull requests, but it cannot request changes.",
        },
        {
            title: "Review levels and sessions",
            body: "The Flow offers Lite and Standard review levels and keeps review sessions. Proval has one review path per push or trigger word.",
        },
        {
            title: "YAML review rules",
            body: "GitLab keeps review instructions and automatic exclusions in .gitlab/duo YAML files. Proval keeps settings in the dashboard and has no path filters.",
        },
        {
            title: "Secret scanning first",
            body: "GitLab runs Gitleaks secret detection before code reaches a model. Proval sends the pull request to the model endpoint you configure.",
        },
    ],
    pickProvalList: [
        "Your code must stay on your network or reach only a model you configure",
        "You review on GitHub or Forgejo, Gitea, and Codeberg",
        "You want to self-host without a GitLab subscription, add-on, or credit commitment",
        "You want to choose the model per repository, including a local one",
    ],
    pickCompetitorList: [
        "All your repositories are GitLab merge requests",
        "You want reviews built into GitLab with no bot to maintain",
        "You want the agentic Flow with broader context, review levels, and approvals",
        "You want Duo features such as IDE suggestions, chat, and test generation",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Issues", url: "https://docs.gitlab.com/user/duo_agent_platform/automations/" },
        { label: "Code review docs", url: "https://docs.gitlab.com/user/gitlab_duo/code_review/" },
        {
            label: "Code Review Flow",
            url: "https://docs.gitlab.com/user/duo_agent_platform/flows/foundational_flows/code_review",
        },
        { label: "Pricing", url: "https://about.gitlab.com/pricing/" },
        { label: "GitLab Credits", url: "https://docs.gitlab.com/subscriptions/gitlab_credits" },
        {
            label: "Self-hosted models",
            url: "https://docs.gitlab.com/administration/gitlab_duo_self_hosted/",
        },
        { label: "Data usage", url: "https://docs.gitlab.com/user/gitlab_duo/data_usage" },
        { label: "Add-ons", url: "https://docs.gitlab.com/subscriptions/subscription-add-ons" },
        { label: "Licensing", url: "https://docs.gitlab.com/development/licensing" },
    ],
    faqList: [
        {
            question: "Is there an open source alternative to GitLab Duo Code Review?",
            answer: "Yes. Proval is an open source AI code review agent you run with Docker Compose. It reviews pull requests on GitHub, GitLab, and Forgejo with a model endpoint you configure. GitLab Duo is a paid add-on, although GitLab Community Edition is a separate MIT project.",
        },
        {
            question: "Can I self-host GitLab Duo Code Review?",
            answer: "Only with a paid GitLab subscription, add-on, or credits. GitLab Self-Managed and Dedicated run the GitLab side, and Duo with self-hosted models lets you run your own AI Gateway and models. Proval runs as a container any team can host without a contract.",
        },
        {
            question: "Is GitLab Duo Code Review free?",
            answer: "The agentic Code Review Flow is available on Free with GitLab Credits, which have a $1 per credit list price. The non-agentic review needs Premium or Ultimate plus the Duo Enterprise add-on. Proval is free and open source.",
        },
        {
            question: "Can I use my own LLM with GitLab Duo Code Review?",
            answer: "Yes for the Code Review Flow with self-hosted models, including models served through vLLM or LiteLLM on an OpenAI compatible endpoint. The non-agentic review with self-hosted models requires Duo Enterprise. Proval lets you pick a model endpoint per repository.",
        },
        {
            question: "Does GitLab Duo Code Review support GitHub, Forgejo, or Gitea?",
            answer: "No integration is documented. The reviewer runs on GitLab merge requests on GitLab.com, Self-Managed, and Dedicated. Proval reviews GitHub and GitLab pull requests and Forgejo, with Gitea and Codeberg through the Forgejo API.",
        },
        {
            question: "Is Proval cheaper than GitLab Duo Code Review?",
            answer: "It depends on the model and usage. A Proval review with a frontier model can cost as much as a SaaS review. GitLab publishes a $1 per credit list price but no fixed per review price for Standard reviews, and the Proval dashboard shows token use per model and repository.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
