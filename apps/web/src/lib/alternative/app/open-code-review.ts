import type { Competitor } from "../competitorList";

export default {
    name: "Open Code Review",
    category: "ai-review",
    title: "Self-Hosted Open Code Review Alternative | Proval",
    description:
        "Open Code Review is a free CLI you run per machine or in CI. Proval is a self-hosted review bot with a dashboard. Both review pull requests with your own model.",
    heroLead: "The Open Code Review alternative that runs as a service",
    intro: "Proval reviews pull requests with an LLM and posts inline comments and replies, much like Open Code Review. The core difference is that Proval is one self-hosted bot service with a dashboard for the whole team, while Open Code Review is a free CLI you install per machine and wire into each CI workflow.",
    verdict:
        "Proval fits teams that want one always-on bot for GitHub, GitLab, and Forgejo, with per-repository settings and a usage dashboard, and no CLI on every developer machine. Open Code Review fits teams that want a free Apache-2.0 CLI they can run in the editor, in CI, or against a local model, with settings in JSON files.",
    ogSubtitle: "A self-hosted review bot with a dashboard, not a CLI.",
    summary: {
        pricing: "Free and open source (Apache-2.0)",
        pullRequest: true,
        issue: false,
        dataOwnership: true,
        ownModel: true,
        openSource: true,
        gitProviderList: ["github", "gitlab", "bitbucket", "gerrit"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "Free Apache-2.0, you pay your model provider",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Source code",
                    competitor: "Open source (Apache-2.0)",
                    proval: "Open source",
                },
                {
                    label: "Hosting",
                    competitor: "Local CLI and CI job, no server",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Self-hosting effort",
                    competitor: "No server, install per machine or CI runner",
                    proval: "One container the team deploys",
                },
                {
                    label: "Where your code goes",
                    competitor: "Diffs go to the model endpoint you configure, sessions stay local",
                    proval: "Only the model endpoint you configure",
                },
                {
                    label: "Configuration",
                    competitor: "~/.opencodereview/config.json and .opencodereview/rule.json",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitLab", competitor: true, proval: true },
                { label: "Forgejo, Gitea, Codeberg", competitor: false, proval: true },
                { label: "Bitbucket", competitor: true, proval: false },
                { label: "Gerrit", competitor: true, proval: false },
            ],
        },
        {
            title: "Review workflow",
            rowList: [
                { label: "Diff review with inline comments", competitor: true, proval: true },
                { label: "Review on a trigger comment", competitor: true, proval: true },
                {
                    label: "Full-file scan without a diff",
                    competitor: "ocr scan reviews whole files",
                    proval: "Pull request diffs only",
                },
                {
                    label: "Built in defect ruleset",
                    competitor: "Multi-language rules for NPE, XSS, SQL injection",
                    proval: false,
                },
                {
                    label: "Include and exclude globs",
                    competitor: "In .opencodereview/rule.json",
                    proval: "Paths to skip go in the custom prompt",
                },
            ],
        },
        {
            title: "How you run it",
            rowList: [
                { label: "CLI review command", competitor: true, proval: false },
                { label: "VS Code and IntelliJ plugins", competitor: true, proval: false },
                { label: "MCP client and custom tools", competitor: true, proval: false },
                { label: "SARIF 2.1.0 output", competitor: true, proval: false },
                {
                    label: "Token usage dashboard",
                    competitor: "Local session viewer",
                    proval: "Per model and repository",
                },
                {
                    label: "Replies in PR and issue threads",
                    competitor: "Posts findings to the PR",
                    proval: true,
                },
            ],
        },
    ],
    shortfallLead:
        "Open Code Review is a CLI, not a bot service, and it is ahead on local control and editor workflows. Here is what Proval adds when you need an always-on reviewer.",
    shortfallList: [
        {
            title: "Free Apache-2.0 CLI",
            body: "Open Code Review is free and licensed Apache-2.0, with no seat price and no server to run. You install it with npm, Homebrew, a script, a binary, or from source.",
        },
        {
            title: "Editor and agent workflows",
            body: "Open Code Review has a VS Code extension, an IntelliJ plugin, and agent skills for Claude Code, Codex, and Cursor. Proval has no IDE extension or CLI.",
        },
        {
            title: "Local model and no key",
            body: "Open Code Review documents Ollama as a local provider and a delegation mode that uses your coding agent model with no OCR-side key. Proval uses the endpoint you configure.",
        },
        {
            title: "Full-file scans and SARIF",
            body: "The ocr scan command reviews whole files without a diff and can emit SARIF 2.1.0 for GitHub Code Scanning. Proval reviews pull request diffs.",
        },
        {
            title: "Rules and path filters",
            body: "Open Code Review ships a built-in multi-language ruleset for defects like null errors, thread safety, XSS, and SQL injection, plus include and exclude globs. Proval has no built-in linters or glob filters.",
        },
        {
            title: "CI recipes for more hosts",
            body: "Open Code Review ships examples for Bitbucket Pipelines, CodeUp, GitFlic, and Gerrit, and its GitHub and GitLab recipes post findings back to the pull or merge request. Proval covers GitHub, GitLab, and Forgejo.",
        },
    ],
    pickProvalList: [
        "You want one always-on bot for the whole team, not a CLI on every machine",
        "You run Forgejo, Gitea, or Codeberg",
        "You want per-repository settings, models, and usage in one dashboard",
        "You want GitHub, GitLab, and Forgejo covered by one service",
    ],
    pickCompetitorList: [
        "You want a free Apache-2.0 CLI with no server or database",
        "You review in VS Code, IntelliJ, or through agent skills",
        "You want a local Ollama model or delegation with no separate API key",
        "You need SARIF output, full-file scans, or CI recipes for Bitbucket and Gerrit",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Website", url: "https://open-codereview.ai/" },
        {
            label: "README",
            url: "https://raw.githubusercontent.com/alibaba/open-code-review/main/README.md",
        },
        {
            label: "CI integrations",
            url: "https://raw.githubusercontent.com/alibaba/open-code-review/main/pages/src/content/docs/en/integrations/ci.md",
        },
        {
            label: "Configuration",
            url: "https://raw.githubusercontent.com/alibaba/open-code-review/main/pages/src/content/docs/en/configuration.md",
        },
        {
            label: "Review rules",
            url: "https://raw.githubusercontent.com/alibaba/open-code-review/main/pages/src/content/docs/en/review-rules.md",
        },
        {
            label: "FAQ and privacy",
            url: "https://raw.githubusercontent.com/alibaba/open-code-review/main/pages/src/content/docs/en/faq.md",
        },
        {
            label: "License",
            url: "https://raw.githubusercontent.com/alibaba/open-code-review/main/LICENSE",
        },
        { label: "Repository", url: "https://api.github.com/repos/alibaba/open-code-review" },
    ],
    faqList: [
        {
            question: "Is Open Code Review free and open source?",
            answer: "Yes. The CLI is Apache-2.0 and the docs show no seat price. You pay only for the model endpoint or coding agent you connect. Proval is also free and open source, but it is a bot service rather than a CLI.",
        },
        {
            question: "Can I self-host Open Code Review?",
            answer: "Yes. It is a local CLI that runs on your machine or CI runner, with no server, license server, or seat minimum. Settings live in ~/.opencodereview/config.json and project rules in .opencodereview/rule.json.",
        },
        {
            question: "Does Open Code Review support GitLab?",
            answer: "Yes. The repository ships a GitLab CI pipeline that posts findings as inline merge request discussions. Proval also reviews GitLab merge requests, alongside GitHub and Forgejo.",
        },
        {
            question: "Does Open Code Review support Forgejo or Gitea?",
            answer: "Not as an integration. No Forgejo or Gitea recipe appears in the docs or examples, and the CLI cannot post comments there on its own. Proval supports Forgejo directly, with Gitea and Codeberg through the Forgejo compatible API.",
        },
        {
            question: "Can I use Open Code Review with Ollama or my own API key?",
            answer: "Yes. A local Ollama endpoint is a documented custom provider, and delegation mode uses your coding agent model with no OCR-side key. Proval accepts any OpenAI compatible or Anthropic endpoint you configure.",
        },
        {
            question: "Is Proval cheaper than Open Code Review?",
            answer: "Both are free and open source. The cost is the LLM API or subscription you connect, so measure your own usage. With a frontier model the two cost about the same per review, since both use the model you connect.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
