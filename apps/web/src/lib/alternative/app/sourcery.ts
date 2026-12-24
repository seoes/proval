import type { Competitor } from "../competitorList";

export default {
    name: "Sourcery",
    category: "ai-review",
    title: "Open Source, Self-Hosted Sourcery Alternative | Proval",
    description:
        "Sourcery charges per seat and meters reviewed lines. Proval is a free, open source reviewer you host with your own model and run on GitHub, GitLab, and Forgejo.",
    heroLead: "The Sourcery alternative you host yourself",
    intro: "Proval reviews pull requests the way Sourcery does, with summaries, inline comments, and thread replies. It runs as one Docker container on your server and uses the model you choose, with no seat charge or reviewed line meter.",
    verdict:
        "Proval is for teams whose code must stay under their control, who run Forgejo, or who want to point reviews at their own model without an Enterprise contract. Sourcery is for teams that want a managed service with IDE reviews, security scanners, and analytics, and are fine paying per seat and per reviewed line.",
    ogSubtitle: "Open source Sourcery alternative you self host with your own model.",
    summary: {
        pricing: "$24 per seat annual, $30 monthly",
        pullRequest: true,
        issue: false,
        dataOwnership: false,
        ownModel: false,
        openSource: false,
        gitProviderList: ["github", "gitlab"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "$24 per seat annual, $30 monthly, metered lines",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Usage limits",
                    competitor: "10k to 160k lines per dev/mo, $20 per 10k top up",
                    proval: "No line meter",
                },
                {
                    label: "Hosting",
                    competitor: "SaaS. Self-hosting needs Enterprise through sales",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "OpenAI and Anthropic, BYOK on Enterprise",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Sourcery cloud, then OpenAI and Anthropic",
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
                { label: "GitHub Enterprise Server", competitor: "Enterprise", proval: false },
                { label: "Bitbucket", competitor: false, proval: false },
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
                {
                    label: "Path filters",
                    competitor: "Glob list in the dashboard",
                    proval: "Custom prompt (no glob filter yet)",
                },
                { label: "Auto approve pull requests", competitor: true, proval: "Optional, off by default" },
                {
                    label: "Configuration",
                    competitor: "Dashboard and agent instruction files",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                { label: "IDE extension", competitor: "VS Code, Cursor, Windsurf, JetBrains", proval: false },
                { label: "Built in security scanners", competitor: true, proval: false },
                { label: "Scheduled whole repo scans", competitor: "Nightly on Scale and Max", proval: false },
                { label: "Test and docstring generation", competitor: true, proval: false },
                { label: "Team analytics", competitor: true, proval: false },
                { label: "REST API and MCP server", competitor: true, proval: false },
                { label: "Jira and Linear issue creation", competitor: true, proval: false },
                { label: "Status check that gates merges", competitor: "On GitHub", proval: false },
            ],
        },
    ],
    dataFlowList: ["Your Git provider", "Sourcery cloud", "OpenAI and Anthropic"],
    shortfallLead:
        "Sourcery is a direct pull request reviewer, not a different kind of tool. Its editor and security surface is stronger, and Proval still overlaps on the review itself.",
    shortfallList: [
        {
            title: "IDE reviews",
            body: "Sourcery reviews code in VS Code, Cursor, Windsurf, and JetBrains, with recipes for tests, docstrings, and diagrams. Proval reviews only on the Git provider.",
        },
        {
            title: "Security scanners",
            body: "Sourcery runs BetterLeaks, OpenGrep, Checkov, and Trivy, plus nightly whole repository scans on Scale and Max. Proval has no built in scanners.",
        },
        {
            title: "Merge gating and approval",
            body: "Sourcery posts a GitHub status check that can gate merges and can approve a pull request. Proval has optional approval but no status check.",
        },
        {
            title: "Analytics and issue tracking",
            body: "Sourcery reports PR cycle time and creates Jira and Linear issues from findings. Proval shows token usage per model and repository.",
        },
        {
            title: "REST API and MCP",
            body: "Sourcery offers a Team plan REST API for findings and an MCP server for coding agents. Proval has neither.",
        },
        {
            title: "SOC 2 and DPA",
            body: "Sourcery is SOC 2 Type 2 certified with a published DPA and a trust center. Proval is self-hosted, so the customer owns the controls.",
        },
    ],
    pickProvalList: [
        "Your code must stay on your network without an Enterprise contract",
        "You want your own model on every plan, including a local endpoint",
        "You run Forgejo, Gitea, or Codeberg",
        "You want open source software with no per seat or per line charge",
    ],
    pickCompetitorList: [
        "You want reviews in the IDE before you commit",
        "You need built in security scanners and scheduled scans",
        "You want merge gating, PR approval, and cycle time analytics",
        "You want a managed service with SOC 2 and a published DPA",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Pricing", url: "https://www.sourcery.ai/pricing/" },
        { label: "Plans", url: "https://docs.sourcery.ai/admin/plans" },
        { label: "Self-hosted", url: "https://docs.sourcery.ai/trust/self-hosted-sourcery/" },
        { label: "Bring your own LLM", url: "https://docs.sourcery.ai/trust/bring-your-own-llm/" },
        { label: "Code retention", url: "https://docs.sourcery.ai/trust/code-retention/" },
        { label: "IDE", url: "https://docs.sourcery.ai/ide/" },
        { label: "Security scanners", url: "https://docs.sourcery.ai/security/scanners/" },
        { label: "Compliance", url: "https://docs.sourcery.ai/trust/compliance/" },
    ],
    faqList: [
        {
            question: "Is there an open source alternative to Sourcery?",
            answer: "Yes. Proval is an open source AI code review agent you run with Docker Compose. It reviews pull requests on GitHub, GitLab, and Forgejo using a model endpoint you configure.",
        },
        {
            question: "How much does Sourcery cost?",
            answer: "Team is $24 per developer per month billed annually, or $30 billed monthly. Usage is metered in reviewed lines, with a $20 top up per 10,000 lines. Open Source is free for public repositories. Proval has no seat charge or line meter.",
        },
        {
            question: "Can I self-host Sourcery?",
            answer: "Only through Enterprise. Sourcery runs entirely inside your own infrastructure under an agreement arranged through sales, with no published price or seat minimum. Proval is built to be self-hosted by any team.",
        },
        {
            question: "Can I use Sourcery with my own LLM or Ollama?",
            answer: "Bring your own LLM is an Enterprise feature set up by sales with a deployment you control such as Anthropic or Azure OpenAI. Two docs pages still say Team, so confirm with sales, and local models are not documented. Proval accepts any OpenAI compatible or Anthropic endpoint on every plan.",
        },
        {
            question: "Does Sourcery support Forgejo or Gitea?",
            answer: "No. The official Git integrations are GitHub and GitLab only. Proval supports Forgejo directly, with Gitea and Codeberg through the Forgejo compatible API.",
        },
        {
            question: "Does Sourcery have security scanning?",
            answer: "Yes. It runs BetterLeaks, OpenGrep, Checkov, and Trivy, with nightly whole repository scans on Scale and Max. Proval has no built in scanners and relies on your existing CI.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
