import type { Competitor } from "../competitorList";

export default {
    name: "CodeRabbit",
    category: "ai-review",
    title: "Open Source, Self-Hosted CodeRabbit Alternative | Proval",
    description:
        "CodeRabbit self-hosting needs Enterprise with 500+ seats. Proval is a free, open source reviewer you host with your own model on GitHub, GitLab, and Forgejo.",
    heroLead: "The CodeRabbit alternative you host yourself",
    intro: "Proval reviews pull requests the way CodeRabbit does, with summaries, inline comments, and thread replies. It runs as one Docker container on your server and uses the model you choose, from a frontier API to Ollama on your own GPU.",
    verdict:
        "Proval is for teams whose code must stay under their control, who run Forgejo or Gitea, or who want to pick and pay for the model themselves. CodeRabbit is for teams that want a managed service with IDE reviews and autofix, and are fine sending code to a SaaS.",
    ogSubtitle: "Open source CodeRabbit alternative you self host with your own model.",
    summary: {
        pricing: "$1 to $3 per review",
        pullRequest: true,
        issue: true,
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
                    competitor: "$1 to $3 per review, or legacy per seat plans",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "SaaS. Self-hosting needs Enterprise with 500+ seats",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "Chosen by CodeRabbit",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "CodeRabbit cloud, then OpenAI and Anthropic",
                    proval: "Only the model endpoint you configure",
                },
                { label: "Source code", competitor: "Closed source", proval: "Open source" },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitLab", competitor: true, proval: true },
                { label: "Forgejo, Gitea, Codeberg", competitor: false, proval: true },
                { label: "Bitbucket", competitor: true, proval: false },
                { label: "Azure DevOps", competitor: true, proval: false },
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
                { label: "Comment on new issues", competitor: true, proval: true },
                {
                    label: "Configuration",
                    competitor: ".coderabbit.yaml in each repository",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                { label: "IDE and CLI reviews", competitor: true, proval: false },
                { label: "Autofix, unit tests, docstrings", competitor: true, proval: false },
                { label: "Built in linters and security scanners", competitor: true, proval: false },
                { label: "Code graph and learnings", competitor: true, proval: false },
            ],
        },
    ],
    dataFlowList: ["Your Git provider", "CodeRabbit cloud", "OpenAI and Anthropic"],
    shortfallList: [
        {
            title: "No IDE or CLI",
            body: "CodeRabbit reviews code in VS Code, JetBrains, and the terminal before a pull request exists. Proval reviews only on the Git provider.",
        },
        {
            title: "No autofix",
            body: "CodeRabbit can apply fixes, write unit tests and docstrings, and resolve merge conflicts. Proval suggests code but never pushes commits.",
        },
        {
            title: "No built in scanners",
            body: "CodeRabbit runs ESLint, Ruff, Gitleaks, Checkov and more next to the AI review. Proval relies on the model and your existing CI.",
        },
        {
            title: "No long term index",
            body: "CodeRabbit keeps a code graph and learns from past feedback. Proval reads the full pull request and its own earlier findings, nothing more.",
        },
        {
            title: "Bitbucket and Azure DevOps",
            body: "CodeRabbit supports both. Proval covers GitHub, GitLab, and Forgejo today.",
        },
        {
            title: "You run it",
            body: "CodeRabbit is an app you install. Proval is a container you deploy, update, and expose to webhooks.",
        },
    ],
    pricePlanList: [
        { name: "CodeRabbit Essentials", perReview: 1 },
        { name: "CodeRabbit Advanced", perReview: 3 },
    ],
    pricingNote:
        "CodeRabbit charges 1 Carrot ($1) per review of up to 25 files on Essentials and 3 Carrots per review of up to 50 files on Advanced. Larger pull requests cost more.",
    migration: {
        file: ".coderabbit.yaml",
        code: `language: en-US
reviews:
  profile: chill
  path_filters:
    - "!dist/**"
  path_instructions:
    - path: "src/**/*.ts"
      instructions: Check error handling
  auto_review:
    enabled: true
    drafts: false
    base_branches:
      - main`,
        mapList: [
            { from: "language", to: "Language" },
            { from: "profile, path_instructions", to: "Custom prompt, in plain language" },
            { from: "path_filters", to: "Custom prompt (no glob filter yet)" },
            { from: "auto_review.enabled", to: "Auto Review (Off, First push, Every push)" },
            { from: "auto_review.drafts", to: "Ignore draft pull requests" },
            { from: "auto_review.base_branches", to: "Allowed target branches" },
            { from: "@coderabbitai review", to: "Review on trigger word" },
        ],
    },
    pickProvalList: [
        "Your code must stay on your network or reach only a model you trust",
        "You use Forgejo, Gitea, or Codeberg",
        "You want to self-host without an Enterprise contract",
        "You want to choose the model per repository",
    ],
    pickCompetitorList: [
        "You want nothing to install or maintain",
        "You need Bitbucket or Azure DevOps",
        "You want reviews in the IDE and CLI, plus autofix",
        "You want built in linters and a code graph",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Issues", url: "https://docs.coderabbit.ai/issues/planner/github" },
        { label: "Pricing", url: "https://www.coderabbit.ai/pricing" },
        { label: "Plans", url: "https://docs.coderabbit.ai/management/plans" },
        { label: "Self-hosted", url: "https://docs.coderabbit.ai/self-hosted/overview" },
        { label: "Platforms", url: "https://docs.coderabbit.ai/platforms/overview" },
        { label: "Data security", url: "https://docs.coderabbit.ai/faq#data-security" },
        { label: "Privacy policy", url: "https://www.coderabbit.ai/privacy-policy" },
        { label: "Configuration", url: "https://docs.coderabbit.ai/reference/configuration" },
    ],
    faqList: [
        {
            question: "Is there an open source alternative to CodeRabbit?",
            answer: "Yes. Proval is an open source AI code review agent that you run with Docker Compose. It reviews pull requests, posts inline comments, and replies in threads on GitHub, GitLab, and Forgejo, using a model endpoint you configure.",
        },
        {
            question: "Can I self-host CodeRabbit?",
            answer: "Only on the Enterprise plan. CodeRabbit documents self-hosting for Enterprise customers with 500 or more seats. Proval is built to be self-hosted by any team, with no contract or minimum size.",
        },
        {
            question: "Can I use CodeRabbit with my own LLM or Ollama?",
            answer: "On CodeRabbit cloud plans the models are chosen by CodeRabbit. Bringing your own model is part of its self-hosted Enterprise deployment. Proval works with any OpenAI compatible endpoint, the OpenAI Responses API, or the Anthropic Messages API, so Ollama, llama.cpp, vLLM, and OpenRouter all work.",
        },
        {
            question: "Does CodeRabbit support Forgejo or Gitea?",
            answer: "CodeRabbit lists GitHub, GitLab, Bitbucket, and Azure DevOps. Forgejo and Gitea are not listed. Proval supports Forgejo directly, and Gitea and Codeberg work through the Forgejo compatible API.",
        },
        {
            question: "Is Proval cheaper than CodeRabbit?",
            answer: "It depends on the model. With a frontier API model, a Proval review can cost about as much as a CodeRabbit review. With an efficient API model or a local model it costs a fraction. The Proval dashboard shows token usage per model and repository, so you can measure your real cost.",
        },
        {
            question: "Can I run Proval and CodeRabbit on the same repository?",
            answer: "Yes. Many teams run both for a week to compare reviews. Turn on Mentioned only for Proval replies so the two bots do not answer the same comment.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
