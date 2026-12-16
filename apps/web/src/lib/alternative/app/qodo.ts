import type { Competitor } from "../competitorList";

export default {
    name: "Qodo",
    category: "ai-review",
    title: "Open Source, Self-Hosted Qodo Alternative | Proval",
    description:
        "Qodo bills pooled credits and keeps BYOK and on-prem for Enterprise. Proval is a free, open source reviewer you host with your own model, Forgejo included.",
    heroLead: "The Qodo alternative you host yourself",
    intro: "Proval reviews pull requests with a summary, inline comments, and replies in threads, much like Qodo. It runs as one Docker container on your server and uses the model you choose, with no credit pool and no Enterprise contract.",
    verdict:
        "Proval is for teams whose code must stay on their network, who run Forgejo or Gitea, or who want to pick the model and pay the provider directly. Qodo is for teams that want a managed platform with multi-agent review, local reviews in the CLI, and support for Bitbucket, Azure DevOps, or Gerrit, and are fine with metered credits or an Enterprise deployment.",
    ogSubtitle: "Open source Qodo alternative you self host with your own model.",
    summary: {
        pricing: "$30/mo = 2,000 pooled credits",
        pullRequest: true,
        issue: false,
        dataOwnership: false,
        ownModel: false,
        openSource: false,
        gitProviderList: ["github", "gitlab", "bitbucket", "azure-devops", "gerrit"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "$30/mo = 2,000 pooled credits, about $1.55 per review",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Credits",
                    competitor: "Expire monthly, overage at the same rate up to your cap",
                    proval: "No credits. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "SaaS. Single-tenant and on-prem are Enterprise only",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "Chosen by Qodo. BYOK on Enterprise only",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Qodo cloud, then OpenAI with zero data retention",
                    proval: "Only the model endpoint you configure",
                },
                {
                    label: "Source code",
                    competitor: "Closed source. PR-Agent is a separate MIT project",
                    proval: "Open source",
                },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitLab", competitor: true, proval: true },
                { label: "Forgejo, Gitea, Codeberg", competitor: "Gitea via PR-Agent only", proval: true },
                { label: "Bitbucket", competitor: true, proval: false },
                { label: "Azure DevOps", competitor: true, proval: false },
                {
                    label: "Gerrit",
                    competitor: true,
                    proval: false,
                },
            ],
        },
        {
            title: "Pull request review",
            rowList: [
                { label: "Review summary", competitor: true, proval: true },
                { label: "Inline comments with code suggestions", competitor: true, proval: true },
                { label: "Review on a trigger comment", competitor: true, proval: true },
                {
                    label: "Multi-agent and cross repo review",
                    competitor: true,
                    proval: false,
                },
                { label: "Comment on new issues", competitor: false, proval: true },
                {
                    label: "Configuration",
                    competitor: ".pr_agent.toml in each repository",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                { label: "IDE and CLI reviews", competitor: true, proval: false },
                { label: "Local reviews before a pull request", competitor: true, proval: false },
                { label: "Code graph and learnings", competitor: true, proval: false },
            ],
        },
    ],
    dataFlowList: ["Your Git provider", "Qodo cloud", "OpenAI"],
    shortfallList: [
        {
            title: "Multi-agent review",
            body: "Qodo matches review depth to risk and runs an Extended multi-agent review for complex changes. It also supports cross repo review. Proval runs one review agent per pull request.",
        },
        {
            title: "Reviews in your coding agent",
            body: "The Agentic Toolbox brings review into your coding agent, and qodo review checks local changes in the terminal before a pull request. Proval reviews on the Git provider only.",
        },
        {
            title: "Code graph and learnings",
            body: "Qodo indexes pull request history and learns from past decisions through its Context Engine. Proval reads the pull request and its own earlier findings, nothing more.",
        },
        {
            title: "Bitbucket and Azure DevOps",
            body: "Qodo supports Bitbucket Cloud, Bitbucket Data Center, and Azure DevOps Cloud. Proval covers GitHub, GitLab, and Forgejo today.",
        },
        {
            title: "Gerrit",
            body: "Qodo supports Gerrit, including air-gapped deployments. Proval has no Gerrit integration.",
        },
        {
            title: "A managed service",
            body: "Qodo is a service you subscribe to. Proval is a container you deploy, update, and expose to webhooks.",
        },
    ],
    pricePlanList: [{ name: "Qodo Pro Team", perReview: 1.55 }],
    pricingNote:
        "Qodo says a review costs about $1.55 on average with no fee per seat. Pro Team is $30 per month for 2,000 pooled credits at $0.015 each. Smaller pull requests draw fewer credits than complex reviews. Credits expire each month, and the trial lasts 14 days with no permanent free tier.",
    pickProvalList: [
        "Your code must stay on your network or reach only a model you trust",
        "You use Forgejo, Gitea, or Codeberg",
        "You want to self-host without an Enterprise contract",
        "You want to choose the model per repository and pay the provider directly",
    ],
    pickCompetitorList: [
        "You want Bitbucket, Azure DevOps, or Gerrit",
        "You want local reviews in your coding agent and CLI",
        "You want multi-agent review and cross repo context",
        "You want a managed service with nothing to deploy",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Pricing", url: "https://www.qodo.ai/pricing/" },
        { label: "Pricing and usage", url: "https://docs.qodo.ai/pricing-and-usage.md" },
        { label: "Deployment models", url: "https://docs.qodo.ai/deployment-models.md" },
        {
            label: "Deployment support",
            url: "https://docs.qodo.ai/install-and-configure/deployment-model-support.md",
        },
        {
            label: "Git provider support",
            url: "https://docs.qodo.ai/install-qodo/git-provider-feature-support.md",
        },
        {
            label: "On-prem requirements",
            url: "https://docs.qodo.ai/on-prem/qodo-on-premise/infrastructure-requirements.md",
        },
        { label: "AI gateway", url: "https://docs.qodo.ai/on-prem/ai-gateway" },
        {
            label: "Configuration",
            url: "https://docs.qodo.ai/configuration/configuration-file",
        },
        {
            label: "Agentic Toolbox",
            url: "https://docs.qodo.ai/agentic-toolbox/agentic-toolbox-overview",
        },
        { label: "CLI", url: "https://www.qodo.ai/cli/" },
        { label: "Context Engine", url: "https://docs.qodo.ai/core-concepts/context-engine" },
        { label: "Pull request history", url: "https://docs.qodo.ai/core-concepts/pr-history" },
        {
            label: "Data privacy",
            url: "https://www.qodo.ai/blog/qodo-security-our-commitment-to-data-privacy-and-security",
        },
        { label: "PR-Agent platforms", url: "https://docs.pr-agent.ai/overview/supported_platforms" },
        { label: "PR-Agent repository", url: "https://github.com/The-PR-Agent/pr-agent" },
        {
            label: "PR-Agent handover",
            url: "https://qodo.ai/blog/qodo-is-handing-pr-agent-over-to-the-community",
        },
    ],
    faqList: [
        {
            question: "Is there an open source alternative to Qodo?",
            answer: "Yes. Proval is an open source AI review agent you run with Docker Compose. It reviews pull requests and posts inline comments using a model endpoint you configure. Qodo itself is closed source, and PR-Agent is a separate community project.",
        },
        {
            question: "Can I self-host Qodo?",
            answer: "Only on Enterprise. Qodo lists single-tenant and on-premises for Enterprise plans, with air-gapped deployments on self-managed Git providers. On-prem needs Kubernetes 1.25, Helm 3, and external PostgreSQL 15 or 16. Proval self-hosts without a contract.",
        },
        {
            question: "Is Qodo free?",
            answer: "Only for 14 days. The trial includes unlimited reviews and credits, and Qodo says there is no permanent free tier. Qualified open source projects can apply to the Qodo for Open Source program. Proval has no subscription or credit pack.",
        },
        {
            question: "Can I use my own model with Qodo?",
            answer: "Only on Enterprise. Qodo marks bring your own keys as not included on Pro Team and included on Enterprise. On-prem uses an AI gateway with your provider keys. With Proval you choose the endpoint per repository on any plan.",
        },
        {
            question: "Does Qodo support Forgejo or Gitea?",
            answer: "Not in the Qodo platform. Its deployment matrix lists GitHub, GitLab, Bitbucket, Azure DevOps, and Gerrit. Gitea appears in the separate community PR-Agent project. Proval supports Forgejo directly, and Gitea and Codeberg through the Forgejo compatible API.",
        },
        {
            question: "How much does a Qodo review cost?",
            answer: "About $1.55 on average, according to Qodo, with no fee per seat. Pro Team is $30 per month for 2,000 credits shared across the team at $0.015 each. Credit use scales with pull request size and risk, and unused credits expire each month. With a frontier API model a Proval review can cost about as much, so measure your own usage.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
