import type { Competitor } from "../competitorList";

export default {
    name: "PR-Agent",
    category: "ai-review",
    title: "PR-Agent Alternative with a Dashboard and Forgejo | Proval",
    description:
        "PR-Agent is a CLI, an Action, and webhook servers you configure with TOML. Proval is one free Docker image with SQLite, a dashboard, and direct Forgejo support.",
    heroLead: "The open source PR-Agent alternative you host yourself",
    intro: "Proval reviews pull requests the way PR-Agent does, with a summary, inline comments, and replies in threads. Both are free and self-hosted, but Proval runs as one Docker image with SQLite and a dashboard, while PR-Agent is a CLI, an Action, and separate webhook servers you configure with TOML.",
    verdict:
        "Proval is for teams that want one container to deploy, a small set of settings per repository, a dashboard for token use, and Forgejo as a supported host. PR-Agent is for teams that need Bitbucket, Azure DevOps, or Gerrit, want extra commands like describe and improve, and are comfortable with TOML and running their own webhooks.",
    ogSubtitle: "Self-hosted PR-Agent alternative with a dashboard and Forgejo support.",
    summary: {
        pricing: "Free, MIT open source",
        pullRequest: true,
        issue: false,
        dataOwnership: true,
        ownModel: true,
        openSource: true,
        gitProviderList: ["github", "gitlab", "forgejo", "bitbucket", "azure-devops", "gerrit"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "Free, MIT licensed. You pay your model provider",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "CLI, GitHub Action, or self-hosted Docker webhook servers",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "Any model reachable through LiteLLM, plus local Ollama or VLLM",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Your Git provider, your PR-Agent deployment, your model provider",
                    proval: "Only the model endpoint you configure",
                },
                { label: "Source code", competitor: "Open source, MIT license", proval: "Open source" },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitLab", competitor: true, proval: true },
                { label: "Forgejo", competitor: "Via Gitea integration", proval: true },
                { label: "Gitea", competitor: true, proval: "Via Forgejo compatible API" },
                { label: "Bitbucket", competitor: true, proval: false },
                { label: "Azure DevOps", competitor: true, proval: false },
                { label: "Gerrit", competitor: true, proval: false },
            ],
        },
        {
            title: "Pull request review",
            rowList: [
                { label: "Review summary", competitor: true, proval: true },
                { label: "Inline comments with code suggestions", competitor: true, proval: true },
                { label: "Review on a trigger comment", competitor: true, proval: true },
                {
                    label: "Skip drafts, filter target branches",
                    competitor: "Draft skip plus glob and regex filters",
                    proval: "Ignore drafts and allowed target branches",
                },
                {
                    label: "Description, docs, labels, changelog commands",
                    competitor: true,
                    proval: false,
                },
                {
                    label: "Configuration",
                    competitor: ".pr_agent.toml in each repository",
                    proval: "Repository settings in the dashboard",
                },
                {
                    label: "Repo context files and agent skills",
                    competitor: "AGENTS.md and SKILL.md files",
                    proval: "Custom prompt only",
                },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                { label: "Committable code suggestions", competitor: true, proval: false },
                { label: "Gated auto approval on the host", competitor: true, proval: "Optional, off by default" },
                { label: "Question answering on a pull request", competitor: true, proval: true },
                {
                    label: "Model provider breadth",
                    competitor: "LiteLLM with dozens of providers",
                    proval: "OpenAI compatible, Responses, Anthropic",
                },
                {
                    label: "Usage visibility",
                    competitor: "OpenTelemetry metrics",
                    proval: "Dashboard with token use per model and repository",
                },
            ],
        },
    ],
    shortfallLead:
        "PR-Agent is free, MIT licensed, and self-hosted just like Proval, but it runs as a CLI, an Action, or separate webhook servers and keeps settings in TOML files. It goes further on hosts and commands, while Proval asks less of you to operate.",
    shortfallList: [
        {
            title: "More git hosts",
            body: "PR-Agent supports Bitbucket Cloud, Bitbucket Server and Data Center, Azure DevOps, Gerrit, and AWS CodeCommit. Proval covers GitHub, GitLab, and Forgejo today.",
        },
        {
            title: "More commands",
            body: "PR-Agent writes descriptions and docs, generates labels, finds similar issues, and updates changelogs from a comment. Proval reviews, replies, and comments on issues, with no command set like this.",
        },
        {
            title: "Committable fixes and approval",
            body: "PR-Agent findings can carry a fix the host offers as a committable suggestion, and it has gated auto approval that is off by default. Proval has optional approval but never pushes commits.",
        },
        {
            title: "Wider model routing",
            body: "LiteLLM gives PR-Agent dozens of providers, including Bedrock, Vertex AI, OpenRouter, and local Ollama or VLLM. Proval accepts OpenAI compatible, Responses, and Anthropic Messages endpoints.",
        },
        {
            title: "Configuration as code",
            body: "PR-Agent layers a repository .pr_agent.toml over global, group, per directory, and external URL settings. Proval keeps settings per repository in a dashboard.",
        },
        {
            title: "Path filters and repo context",
            body: "PR-Agent has glob and regex path filters plus AGENTS.md and SKILL.md context files. Proval has no glob filters and puts paths to skip in the custom prompt.",
        },
    ],
    migration: {
        file: ".pr_agent.toml",
        code: `[config]
model = "gpt-6.1-sol"
reasoning_effort = "medium"
response_language = "en-US"

[pr_reviewer]
extra_instructions = "Focus on error handling"

[github_app]
feedback_on_draft_pr = false`,
        mapList: [
            { from: "[config] model", to: "Model" },
            { from: "[config] reasoning_effort", to: "Reasoning effort" },
            { from: "[config] response_language", to: "Language" },
            { from: "[pr_reviewer] extra_instructions", to: "Custom prompt" },
            { from: "[github_app] feedback_on_draft_pr", to: "Ignore draft pull requests" },
            { from: "comment command /review", to: "Review on trigger word" },
        ],
    },
    pickProvalList: [
        "You want one Docker image with SQLite and a dashboard for token use",
        "You use Forgejo directly, or Gitea and Codeberg through its compatible API",
        "You want a small set of settings per repository in a dashboard",
        "You do not need extra commands or Bitbucket, Azure DevOps, and Gerrit",
    ],
    pickCompetitorList: [
        "You need Bitbucket, Azure DevOps, Gerrit, or CodeCommit",
        "You want describe, docs, labels, similar issues, and changelog commands",
        "You want committable fixes or gated auto approval on your host",
        "You want configuration as code and many model providers through LiteLLM",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Issues", url: "https://docs.pr-agent.ai/commands/similar_issues/" },
        { label: "Repository", url: "https://github.com/The-PR-Agent/pr-agent" },
        { label: "License", url: "https://github.com/The-PR-Agent/pr-agent/blob/main/LICENSE" },
        { label: "Platforms", url: "https://docs.pr-agent.ai/overview/supported_platforms" },
        { label: "Models", url: "https://docs.pr-agent.ai/usage-guide/changing_a_model" },
        { label: "Configuration", url: "https://docs.pr-agent.ai/usage-guide/configuration_reference" },
        { label: "Config options", url: "https://docs.pr-agent.ai/usage-guide/configuration_options" },
        { label: "Data privacy", url: "https://docs.pr-agent.ai/overview/data_privacy" },
        { label: "Commands", url: "https://docs.pr-agent.ai/commands" },
    ],
    faqList: [
        {
            question: "Can I self-host PR-Agent?",
            answer: "Yes. It is MIT licensed and runs locally through pip, as a GitHub Action, or as a self-hosted Docker webhook server. There is no seat minimum or license server. Proval also self-hosts, as one Docker image with SQLite.",
        },
        {
            question: "Is PR-Agent a free tier of Qodo?",
            answer: "No. The README says it is not the Qodo offering for open source projects. Qodo runs a separate free plan for eligible public GitHub repos with 200 or more stars, plus a paid platform. PR-Agent is MIT licensed and community owned.",
        },
        {
            question: "Does PR-Agent support GitLab and Forgejo?",
            answer: "GitLab.com and self-managed GitLab work through a webhook, a pipeline, or the CLI. Forgejo is handled through PR-Agent's first class Gitea integration, and no separate Forgejo row was found. Proval supports Forgejo directly.",
        },
        {
            question: "Can I use PR-Agent with Ollama or my own API key?",
            answer: "Yes. It uses LiteLLM, accepts OpenAI compatible and Anthropic compatible endpoints, and documents local Ollama and VLLM setups. Proval accepts OpenAI compatible, Responses, and Anthropic Messages endpoints.",
        },
        {
            question: "Is PR-Agent still maintained after the Qodo donation?",
            answer: "Yes. Version 0.51.0 shipped on 2026-11-30 and the latest commit checked was on 2026-12-14. Qodo donated the project and it is community owned. Qodo Merge became Qodo 2.0, but PR-Agent continues as a separate project.",
        },
        {
            question: "Is Proval cheaper than PR-Agent?",
            answer: "Neither has a list price. Both are free and self-hosted, so the real cost is the model API and your infrastructure. With a frontier model a Proval review can cost as much as a hosted review, so measure your own usage.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
