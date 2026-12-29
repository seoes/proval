import type { Competitor } from "../competitorList";

export default {
    name: "Greptile",
    category: "ai-review",
    title: "Open Source, Self-Hosted Greptile Alternative | Proval",
    description:
        "Greptile bills $1 per credit, and self-hosting needs an Enterprise license. Proval is a free, open source reviewer you host with your own model.",
    heroLead: "The Greptile alternative you host yourself",
    intro: "Proval reviews pull requests the way Greptile does, with summaries, inline comments, and thread replies. It runs as one Docker container on your server and uses the model you choose, without the credit meter or the Enterprise license Greptile needs to self-host.",
    verdict:
        "Proval is for teams whose code must stay under their control, who want to pick and pay for the model themselves, or who run Forgejo. Greptile is for teams that want a managed service with a codebase graph, runtime tests in TREX, and reviews in the IDE, and are fine with credit based billing.",
    ogSubtitle: "Open source Greptile alternative you self host with your own model.",
    summary: {
        pricing: "$1/credit, no seat fees",
        pullRequest: true,
        issue: false,
        dataOwnership: false,
        ownModel: false,
        openSource: false,
        gitProviderList: ["github", "gitlab", "forgejo", "bitbucket"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "$1/credit, no seat fees, Starter 50 credits/mo free",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Per review credits",
                    competitor: "Base 1, Plus 3, Apex 10, Auto bills the tier that ran",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "SaaS. Self-host needs an Enterprise license",
                    proval: "Self-hosted with Docker Compose",
                },
                { label: "Managed service", competitor: true, proval: false },
                {
                    label: "Where your code goes",
                    competitor: "Greptile cloud on AWS, then LLM providers",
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
                { label: "Bitbucket Cloud", competitor: true, proval: false },
                {
                    label: "Forgejo or Gitea",
                    competitor: "Gitea on Enterprise, Forgejo not listed",
                    proval: true,
                },
                {
                    label: "GitHub Enterprise Server",
                    competitor: "Enterprise",
                    proval: false,
                },
                {
                    label: "GitLab Self-Managed",
                    competitor: "Enterprise",
                    proval: true,
                },
                { label: "Perforce", competitor: "Enterprise on premises", proval: false },
                { label: "Azure DevOps", competitor: false, proval: false },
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
                { label: "Comment on new issues", competitor: "Not documented", proval: true },
                { label: "Auto approve clean pull requests", competitor: true, proval: "Optional, off by default" },
                {
                    label: "Review depth settings",
                    competitor: "Base, Plus, Apex, Auto with tier rules",
                    proval: "Reasoning effort per repository",
                },
                {
                    label: "Configuration",
                    competitor: "greptile.json or .greptile/ per repository",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                { label: "Code graph and repository index", competitor: true, proval: false },
                { label: "Runtime end to end tests (TREX)", competitor: true, proval: false },
                { label: "Security Review", competitor: true, proval: false },
                { label: "IDE and CLI reviews", competitor: true, proval: false },
                { label: "MCP server and agent integrations", competitor: true, proval: false },
                { label: "Learning from feedback", competitor: true, proval: false },
            ],
        },
    ],
    dataFlowList: ["Your Git provider", "Greptile cloud on AWS", "OpenAI, Anthropic, and other LLM subprocessors"],
    shortfallList: [
        {
            title: "Codebase graph and context",
            body: "Greptile builds a graph of functions, classes, imports, and dependencies and queries it during review, including across adjacent repositories. Proval reads the pull request and the context you configure without a repository index.",
        },
        {
            title: "Runtime tests in TREX",
            body: "Greptile runs the changed app in a sandbox and tests end to end flows, posting a video of the result. Proval does not execute code or run tests.",
        },
        {
            title: "IDE, CLI, and MCP",
            body: "Greptile reviews local branches with the greptile review command and exposes comments and rules through MCP in Claude, Cursor, VS Code, and Codex. Proval reviews only on the Git provider.",
        },
        {
            title: "Learning and knowledge base",
            body: "Greptile learns from thumbs feedback over weeks, indexes custom rules, and exposes a synthesized knowledge base. Proval has no long term learnings.",
        },
        {
            title: "Auto approve and Security Review",
            body: "Greptile can approve low risk pull requests and runs a threat model Security Review. Proval has optional approval but no built in security scanner.",
        },
        {
            title: "Git provider breadth",
            body: "Greptile covers Bitbucket Cloud on every plan and adds GitHub Enterprise, GitLab Self-Managed, Bitbucket Data Center, Gitea, and Perforce on Enterprise. Proval covers GitHub, GitLab, and Forgejo.",
        },
    ],
    pricePlanList: [
        { name: "Greptile Base review", perReview: 1 },
        { name: "Greptile Plus review", perReview: 3 },
        { name: "Greptile Apex review", perReview: 10 },
    ],
    pricingNote:
        "Greptile charges $1 per prepaid credit shared across your organization, with no seat fees. A Base review uses 1 credit, Plus 3, and Apex 10. Auto picks a tier from the size and risk of each pull request and bills the tier that ran, so larger pull requests can cost more. TREX adds 3 credits per run. Only completed reviews spend credits. Starter is free for one developer with 50 credits a month, and startups with 20 or fewer employees and under $2M revenue get 500 credits a month for 6 months. Qualifying open source projects are free.",
    migration: {
        file: "greptile.json",
        code: `{
  "strictness": 2,
  "commentTypes": ["logic", "syntax"],
  "effort": "plus",
  "autoReview": ["open", "push"],
  "triggerOnDrafts": false,
  "includeBranches": ["main", "release/**"],
  "ignorePatterns": ["dist/**", "*.lock"],
  "instructions": "Focus on error handling and API contracts"
}`,
        mapList: [
            { from: "strictness, commentTypes", to: "Custom prompt, in plain language" },
            { from: "instructions", to: "Custom prompt" },
            { from: "effort", to: "Reasoning effort (per repository, not per pull request)" },
            { from: "autoReview", to: "Auto Review (Off, First push, Every push)" },
            { from: "triggerOnDrafts", to: "Ignore draft pull requests" },
            { from: "includeBranches", to: "Allowed target branches" },
            { from: "ignorePatterns", to: "Custom prompt (no glob filter yet)" },
            { from: "@greptileai review", to: "Review on trigger word" },
        ],
    },
    pickProvalList: [
        "Your code must stay on your network without an Enterprise license",
        "You want any OpenAI compatible or Anthropic endpoint on every plan",
        "You run Forgejo, Gitea, or Codeberg without buying an Enterprise tier",
        "You want open source software and no credit meter per review",
    ],
    pickCompetitorList: [
        "You want a managed service with no infrastructure to maintain",
        "You need a codebase graph index and cross repository context",
        "You want runtime tests in TREX, Security Review, or auto approve",
        "You need Bitbucket Cloud, Gitea, Perforce, MCP, or IDE reviews",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Pricing", url: "https://www.greptile.com/pricing.md" },
        { label: "Billing and seats", url: "https://www.greptile.com/docs/account/billing-seats.md" },
        { label: "Review tiers", url: "https://www.greptile.com/docs/code-review/review-tiers.md" },
        { label: "Security", url: "https://www.greptile.com/security.md" },
        { label: "Trust center", url: "https://trust.greptile.com/" },
        { label: "Subprocessors", url: "https://trust.greptile.com/subprocessors" },
        { label: "Code providers", url: "https://www.greptile.com/docs/integrations/code-providers.md" },
        { label: "Deployment options", url: "https://www.greptile.com/docs/self-hosting/deployment-options.md" },
        { label: "Self-hosted", url: "https://www.greptile.com/docs/self-hosting/self-hosted-greptile.md" },
        { label: "Configuration", url: "https://www.greptile.com/docs/code-review/greptile-json-reference.md" },
        { label: "MCP", url: "https://www.greptile.com/docs/mcp/overview.md" },
        { label: "CLI", url: "https://www.greptile.com/docs/code-review/greptile-cli.md" },
        { label: "Enterprise", url: "https://www.greptile.com/enterprise.md" },
        { label: "Changelog", url: "https://www.greptile.com/docs/changelog" },
    ],
    faqList: [
        {
            question: "Is there an open source alternative to Greptile?",
            answer: "Yes. Proval is an open source AI code review agent you run with Docker Compose. It reviews pull requests on GitHub, GitLab, and Forgejo using a model endpoint you configure.",
        },
        {
            question: "Can I self-host Greptile?",
            answer: "Only with an Enterprise license. Greptile documents self-hosting in your own infrastructure with Docker Compose or Kubernetes, and you provide Postgres and Redis. Proval is built to be self-hosted by any team, with no contract or minimum size.",
        },
        {
            question: "Does Greptile still charge per seat?",
            answer: "No. Greptile moved to $1 per prepaid credit with no seat fees. Starter is free for one developer with 50 credits a month. Proval has no credit meter, and you pay your model provider.",
        },
        {
            question: "Can I use my own LLM or Ollama with Greptile?",
            answer: "Only on a licensed self-hosted deployment. On Greptile cloud the models are chosen by Greptile. You set the base URL and keys of any OpenAI compatible provider, so Ollama and other local models work there. Proval accepts any OpenAI compatible or Anthropic endpoint on every plan.",
        },
        {
            question: "Does Greptile support Forgejo or Gitea?",
            answer: "Gitea on Enterprise, but not Forgejo. Neither Forgejo nor Azure DevOps is in the provider list. Proval supports Forgejo directly, with Gitea and Codeberg through the Forgejo compatible API.",
        },
        {
            question: "Where does Greptile send my code?",
            answer: "On the cloud, to AWS and LLM subprocessors such as OpenAI and Anthropic under zero data retention agreements. Greptile may use aggregated, anonymized data for model training unless an admin turns off the Help us improve Greptile setting. Proval sends code only to the model endpoint you configure.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
