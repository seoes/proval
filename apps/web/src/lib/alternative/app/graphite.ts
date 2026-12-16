import type { Competitor } from "../competitorList";

export default {
    name: "Graphite",
    category: "ai-review",
    title: "Self-Hosted Graphite Code Review Alternative | Proval",
    description:
        "Graphite is a hosted service for GitHub only. Proval is a free, open source code reviewer you host with your own model on GitHub, GitLab, and Forgejo.",
    heroLead: "The Graphite code review alternative you host yourself",
    intro: "Proval reviews pull requests with a summary and inline comments, as Graphite Agent does. It runs as one container on your server with the model you choose, while Graphite is a hosted service that works only on GitHub. Cursor agreed to acquire Graphite in December 2025, and Graphite still runs as its own product.",
    verdict:
        "Proval is for teams that need to self-host, choose their own model, or review on GitLab and Forgejo. Graphite is for teams that want a managed GitHub workspace with stacked pull requests, a merge queue, and a PR inbox.",
    ogSubtitle: "Self-hosted Graphite code review alternative with your own model.",
    summary: {
        pricing: "$20 to $40 per user, annual",
        pullRequest: true,
        issue: false,
        dataOwnership: false,
        ownModel: false,
        openSource: false,
        gitProviderList: ["github"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "Hobby free. Starter $20, Team $40 per user, billed annually",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Who counts as a seat",
                    competitor: "Anyone in the workspace or whose PR Graphite Agent reviews",
                    proval: "No seats. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "SaaS only. GHES on Enterprise is a cloud connection",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "AI reviews",
                    competitor: "Limited on Hobby and Starter, unlimited on Team",
                    proval: "Unlimited. You pay your model provider",
                },
                {
                    label: "Model",
                    competitor: "Managed Anthropic and OpenAI. No BYOK or local model",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Graphite cloud, then Anthropic and OpenAI",
                    proval: "Only the model endpoint you configure",
                },
                { label: "Source code", competitor: "Closed source", proval: "Open source" },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitHub Enterprise Server", competitor: "Enterprise", proval: false },
                { label: "GitLab", competitor: false, proval: true },
                { label: "Forgejo, Gitea, Codeberg", competitor: false, proval: true },
                { label: "Bitbucket, Azure DevOps", competitor: false, proval: false },
            ],
        },
        {
            title: "Pull request review",
            rowList: [
                { label: "Review summary", competitor: true, proval: true },
                { label: "Inline comments with code suggestions", competitor: true, proval: true },
                { label: "Replies in review threads", competitor: true, proval: true },
                { label: "Review on a trigger comment", competitor: true, proval: true },
                { label: "Skip drafts, filter target branches", competitor: true, proval: true },
                { label: "PR inbox and notifications", competitor: true, proval: false },
                {
                    label: "AI review rules, exclusions, file-based rules",
                    competitor: true,
                    proval: "Custom prompt only",
                },
                {
                    label: "Configuration",
                    competitor: "Web dashboard, no config file",
                    proval: "Repository settings in the dashboard",
                },
                { label: "Comment on new issues", competitor: false, proval: true },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                { label: "Stacked PRs (gt CLI, VS Code, MCP)", competitor: true, proval: false },
                { label: "Merge queue", competitor: "Team and Enterprise", proval: false },
                { label: "Automations and team insights", competitor: true, proval: false },
                { label: "Graphite Chat and CI summaries", competitor: true, proval: false },
            ],
        },
    ],
    dataFlowList: ["Your Git provider", "Graphite cloud", "Anthropic and OpenAI"],
    shortfallList: [
        {
            title: "Stacked pull requests",
            body: "Graphite's gt CLI, VS Code extension, and MCP manage stacked branches and stack-aware merges. Proval has no CLI or stacking workflow.",
        },
        {
            title: "Merge queue",
            body: "Graphite merges stacks through a queue, Basic on Team and Advanced on Enterprise. Proval has no merge queue.",
        },
        {
            title: "PR inbox and automations",
            body: "Graphite has a PR inbox, Slack notifications, team insights, and rules that add reviewers, labels, and comments. Proval posts review comments only.",
        },
        {
            title: "Chat and CI summaries",
            body: "Graphite Agent offers chat over the codebase and CI summaries with suggested fixes. Proval produces a review summary and inline comments only.",
        },
        {
            title: "AI review customization",
            body: "Graphite offers custom rules, exclusions, file-based rules, and PR-level filters in its dashboard. Proval offers a custom prompt and per-repository settings.",
        },
        {
            title: "Hosted service",
            body: "Graphite is a hosted app you sign up for. Proval is a container you deploy, update, and expose to webhooks.",
        },
    ],
    pickProvalList: [
        "Your code must stay on your network or reach only a model you configure",
        "You review on GitLab, Forgejo, Gitea, or Codeberg",
        "You want to self-host without an Enterprise contract or seat minimum",
        "You want to choose the model per repository, including a local one",
    ],
    pickCompetitorList: [
        "You want stacked PRs with a merge queue and a PR inbox on GitHub",
        "You want Graphite Chat, automations, and CI summaries in one app",
        "You use GitHub Enterprise Server and need a vendor that connects to it",
        "You want a hosted service with nothing to deploy or maintain",
    ],
    verifiedAt: "2026-12-16",
    sourceList: [
        { label: "Pricing", url: "https://graphite.com/pricing" },
        { label: "Plans", url: "https://graphite.dev/docs/billing-plans" },
        { label: "Pricing FAQ", url: "https://graphite.com/docs/pricing-faq" },
        { label: "AI privacy and security", url: "https://graphite.com/docs/ai-privacy-and-security" },
        { label: "Privacy and security", url: "https://graphite.com/docs/privacy-and-security" },
        { label: "Trust center", url: "https://trust.graphite.com/subprocessors" },
        { label: "AI reviews setup", url: "https://graphite.com/docs/ai-reviews-setup" },
        { label: "AI review customization", url: "https://graphite.com/docs/ai-review-customization" },
        { label: "Automations", url: "https://graphite.com/docs/automations" },
        { label: "AI review comments", url: "https://graphite.com/docs/ai-review-comments" },
        { label: "Git providers", url: "https://graphite.com/guides/ai-code-review-agents" },
        { label: "Cursor acquisition", url: "https://cursor.com/blog/graphite" },
        { label: "Cursor Cloud Agents", url: "https://graphite.com/docs/agents" },
        {
            label: "Stacked PRs GA",
            url: "https://github.blog/changelog/2026-10-06-stacked-pull-requests-generally-available/",
        },
    ],
    faqList: [
        {
            question: "Is there an open source alternative to Graphite?",
            answer: "Yes. Proval is an open source AI code review agent you run with Docker Compose. It reviews pull requests and posts inline comments on GitHub, GitLab, and Forgejo, using a model endpoint you configure. Graphite is a closed source hosted service.",
        },
        {
            question: "Can I self-host Graphite?",
            answer: "No. Graphite is SaaS only. Its Enterprise plan supports GitHub Enterprise Server, which connects a GHES instance to Graphite's cloud. It is not a self-hosted Graphite. Proval runs as a container you host yourself, with no contract or seat minimum.",
        },
        {
            question: "Can I use Graphite with GitLab, Bitbucket, or Forgejo?",
            answer: "No. Graphite supports GitHub.com on every plan and GitHub Enterprise Server on Enterprise only. GitLab, Bitbucket, Azure DevOps, and Forgejo are not supported at any tier. Proval reviews on GitHub, GitLab, and Forgejo, with Gitea and Codeberg through the Forgejo API.",
        },
        {
            question: "Can I use my own model or API key with Graphite?",
            answer: "No. Graphite uses managed Anthropic and OpenAI models, with no BYOK or local model option. Proval works with any OpenAI compatible endpoint, the OpenAI Responses API, or the Anthropic Messages API, so Ollama, llama.cpp, vLLM, and OpenRouter work.",
        },
        {
            question: "Does Graphite send my code to an AI provider?",
            answer: "Only when you enable an AI feature. Graphite says AI features are opt-in and it asks for approval before sending data to its AI subprocessors, currently Anthropic and OpenAI. Neither Graphite nor its subprocessors train on your code. Proval sends code only to the endpoint you configure.",
        },
        {
            question: "Is Graphite part of Cursor now?",
            answer: "Yes. Cursor announced a definitive agreement to acquire Graphite on 2025-12-19 and said Graphite would keep operating independently with the same team and product. Graphite is still sold on its own plans, Cursor Cloud Agents now run inside Graphite, and Bugbot remains a separate review product. Proval is not tied to any model or editor vendor.",
        },
        {
            question: "Is Graphite still needed for stacked PRs now that GitHub has them?",
            answer: "Graphite still adds useful workflow tools. GitHub made stacked pull requests generally available on 2026-10-06 on all github.com plans, with a free gh stack CLI and a stack-aware merge queue. Graphite also has a PR inbox, automations, Graphite Chat, and CI summaries. Proval does not do stacked PRs and focuses on self-hosted review across providers.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
