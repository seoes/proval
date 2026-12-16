import type { Competitor } from "../competitorList";

export default {
    name: "Cursor Bugbot",
    category: "ai-review",
    title: "Open Source, Self-Hosted Cursor Bugbot Alternative | Proval",
    description:
        "Cursor Bugbot runs in the vendor cloud with usage billing. Proval is a free, open source reviewer you host with your own model on GitHub, GitLab, and Forgejo.",
    heroLead: "The Cursor Bugbot alternative you host yourself",
    intro: "Proval reviews pull requests the way Cursor Bugbot does, with a summary and inline comments on the changes. Bugbot is still the review product after Cursor became Grok Build on 2026-11-30, but Proval runs as one Docker container you host yourself and uses the model you choose.",
    verdict:
        "Proval is for teams whose code must stay under their control, who run Forgejo or Gitea, or who want to pick the model and pay the provider directly. Cursor Bugbot is for teams on GitHub or GitLab that want a managed reviewer with autofix, pre-push review, and Bitbucket or Azure DevOps coverage, and are fine with cloud processing and usage billing.",
    ogSubtitle: "Open source Cursor Bugbot alternative you self host with your own model.",
    summary: {
        pricing: "$1 to $1.50 per review",
        pullRequest: true,
        issue: false,
        dataOwnership: false,
        ownModel: false,
        openSource: false,
        gitProviderList: ["github", "gitlab", "bitbucket", "azure-devops"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "$1 to $1.50 per review on a plan from $30 per month",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Rate card",
                    competitor: "Usage based since May 2026, no fixed per review rate",
                    proval: "No vendor fee. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "SaaS. Reviews run in the vendor cloud",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "Chosen by Bugbot, frontier and in-house models",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Grok Build cloud, then frontier and in-house models",
                    proval: "Only the model endpoint you configure",
                },
                { label: "Source code", competitor: "Proprietary", proval: "Open source" },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitLab", competitor: true, proval: true },
                {
                    label: "GitLab self-managed",
                    competitor: "Self-Hosted, Teams or Enterprise seat",
                    proval: true,
                },
                {
                    label: "Forgejo, Gitea, Codeberg",
                    competitor: false,
                    proval: true,
                },
                { label: "Bitbucket Cloud and Data Center", competitor: true, proval: false },
                {
                    label: "Azure DevOps Services",
                    competitor: "Public beta, no autofix",
                    proval: false,
                },
                { label: "GitHub Enterprise Server", competitor: true, proval: false },
                { label: "Origin", competitor: true, proval: false },
            ],
        },
        {
            title: "Pull request review",
            rowList: [
                { label: "Review summary", competitor: true, proval: true },
                {
                    label: "Inline comments with code suggestions",
                    competitor: true,
                    proval: true,
                },
                {
                    label: "Review on a trigger comment",
                    competitor: "cursor review or bugbot run",
                    proval: "@proval review",
                },
                {
                    label: "Incremental review of new changes",
                    competitor: true,
                    proval: false,
                },
                {
                    label: "Review effort levels",
                    competitor: "Low, Default, High, Smart",
                    proval: "Reasoning effort per repository",
                },
                {
                    label: "Configuration",
                    competitor: ".cursor/BUGBOT.md and .cursor/config/bugbot.yaml",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                {
                    label: "Autofix commits",
                    competitor: "Branch or commit mode by provider",
                    proval: false,
                },
                {
                    label: "Pre-push review in editor and web",
                    competitor: "/review before pushing",
                    proval: false,
                },
                {
                    label: "Codebase context",
                    competitor: "Reads the full repo context",
                    proval: false,
                },
                {
                    label: "Rule learning from merged pull requests",
                    competitor: true,
                    proval: false,
                },
                {
                    label: "Review analytics API",
                    competitor: "Enterprise Bugbot and Admin API",
                    proval: "Token usage per model and repository",
                },
                {
                    label: "PR approval routing",
                    competitor: "PR Routing and Approval",
                    proval: false,
                },
                {
                    label: "Compliance attestations",
                    competitor: "SOC 2 Type II, ISO 27001, ISO 42001",
                    proval: "Self-hosted control, no vendor claims",
                },
            ],
        },
    ],
    dataFlowList: ["Your Git provider", "Grok Build cloud", "Frontier and in-house model providers"],
    shortfallLead:
        "Cursor Bugbot and Proval are like for like AI pull request reviewers. Bugbot is stronger on managed features and host coverage, while Proval is stronger on control and self-hosting.",
    shortfallList: [
        {
            title: "Autofix commits",
            body: "Bugbot applies fixes from review comments, with branch or commit modes that differ by provider. Proval suggests code but never pushes commits.",
        },
        {
            title: "Review before pushing",
            body: "Bugbot runs /review in the editor and on the web before a pull request exists. Proval reviews only after a pull request is open on the Git provider.",
        },
        {
            title: "Codebase context",
            body: "Bugbot reads how the changed code interacts with the rest of your codebase. Proval has no repository index or code graph.",
        },
        {
            title: "Learning and analytics",
            body: "Bugbot learns rules from merged pull requests and exposes per finding analytics through an Enterprise API. Proval has no long term learnings.",
        },
        {
            title: "Host coverage",
            body: "Bugbot covers Bitbucket Cloud, Bitbucket Data Center, Azure DevOps Services, and its own Origin host. Proval covers GitHub, GitLab, and Forgejo.",
        },
        {
            title: "Compliance and controls",
            body: "Bugbot carries SOC 2 Type II, ISO 27001, and ISO 42001 attestations and offers data residency. Proval gives you self-hosted data control without vendor certifications.",
        },
    ],
    pricePlanList: [
        { name: "Bugbot average low", perReview: 1 },
        { name: "Bugbot average high", perReview: 1.5 },
    ],
    pricingNote:
        "Cursor publishes an average of $1.00 to $1.50 per review. These are the vendor's published averages, not a fixed rate. The real charge varies with pull request size and complexity, and higher effort levels cost more. Bugbot also needs a plan from $30 per month.",
    pickProvalList: [
        "Your code must stay on your network or reach only a model you trust",
        "You use Forgejo, Gitea, or Codeberg",
        "You want to self-host without an Enterprise contract or seat minimum",
        "You want to choose the model per repository and pay the provider directly",
    ],
    pickCompetitorList: [
        "You want a managed reviewer with nothing to deploy",
        "You need autofix commits, pre-push review, or codebase context",
        "You need Bitbucket, Azure DevOps Services, or Origin coverage",
        "You want analytics, rule learning, and Enterprise compliance controls",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Bugbot docs", url: "https://docs.grok.com/build/agents-window/bugbot" },
        {
            label: "Pricing",
            url: "https://cursor.com/help/account-and-billing/bugbot-usage-based-billing",
        },
        { label: "Rebrand", url: "https://grok.com/news/cursor-is-now-grok-build" },
        { label: "Git providers", url: "https://grok.com/help/integrations/github-gitlab" },
        { label: "Plans", url: "https://docs.grok.com/build/agents-window/models-and-pricing" },
        { label: "Security", url: "https://cursor.com/security" },
        { label: "Data use", url: "https://cursor.com/data-use" },
        { label: "Subprocessors", url: "https://trust.cursor.com/subprocessors" },
    ],
    faqList: [
        {
            question: "Is Cursor Bugbot still available after the rebrand to Grok Build?",
            answer: "Yes. Bugbot is still the pull request review product, and the GitHub check keeps the name Cursor Bugbot. The app and brand became Grok Build on 2026-11-30 when Cursor was folded into the Grok family. Proval is a separate open source reviewer you host yourself.",
        },
        {
            question: "Can I self-host Cursor Bugbot?",
            answer: "No. Bugbot reviews run in the vendor cloud. Self-Hosted Machines keep agent tool execution on your machine but the agent loop stays in the cloud, and that feature is for Cloud Agents rather than Bugbot. Proval runs self-hosted with Docker Compose.",
        },
        {
            question: "Does Bugbot support GitLab and self-hosted GitLab?",
            answer: "Yes. GitLab.com and GitLab Self-Hosted are official integrations. GitLab needs a paid Premium or Ultimate plan, and self-hosted GitLab needs a Teams or Enterprise seat. Proval also reviews on GitLab and Forgejo.",
        },
        {
            question: "Does Bugbot support Forgejo or Gitea?",
            answer: "No. The listed providers are GitHub, GitLab, Bitbucket, Azure DevOps, and Origin. Proval supports Forgejo directly, and Gitea and Codeberg through the Forgejo compatible API.",
        },
        {
            question: "Can I use my own LLM or API key with Bugbot?",
            answer: "No for reviews. Bugbot uses frontier and in-house models chosen by the vendor. Grok Build coding agents accept personal API keys on paid tiers, but no official page extends model choice to Bugbot reviews. Proval accepts any OpenAI compatible or Anthropic Messages endpoint, including a local model.",
        },
        {
            question: "Is Proval cheaper than Cursor Bugbot?",
            answer: "Not in general. Bugbot publishes an average of $1.00 to $1.50 per review on a plan from $30 per month. Proval is free and open source, but you pay your own model tokens, and a frontier review can cost about the same. Measure your own usage.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
