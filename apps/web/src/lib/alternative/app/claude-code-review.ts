import type { Competitor } from "../competitorList";

export default {
    name: "Claude Code Review",
    category: "ai-review",
    title: "Self-Hosted Claude Code Review Alternative | Proval",
    description:
        "Claude Code Review is a hosted service for GitHub only. Proval is a free, open source reviewer you self-host with your model on GitHub, GitLab, and Forgejo.",
    heroLead: "The Claude Code Review alternative you host yourself",
    intro: "Proval reviews pull requests with a summary and inline comments, the way Claude Code Review does. It runs as one container you host, uses a model you choose, and also reviews GitLab and Forgejo, while Claude Code Review is an Anthropic hosted service for GitHub only.",
    verdict:
        "Proval is for teams that need to self-host, bring their own model endpoint, or review on GitLab and Forgejo without a seat minimum. Claude Code Review is for teams already on Claude Team or Enterprise that want a managed GitHub reviewer with a verification stage, severity ranking, and no workflow file to maintain.",
    ogSubtitle: "Self-hosted Claude Code Review alternative with your own model.",
    summary: {
        pricing: "Usage credits at API token rates",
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
                    competitor: "Usage credits at API token rates, plus a Team or Enterprise seat",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Seat minimum",
                    competitor: "Team needs two seats, annual or monthly",
                    proval: "No seats. You pay your model provider",
                },
                {
                    label: "Cost per review",
                    competitor: "No flat price. Token use set by level, size, and verification",
                    proval: "Token cost on your own endpoint",
                },
                {
                    label: "Hosting",
                    competitor: "Anthropic managed cloud only, no self-hosting",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "Chosen by Claude, no model selection in admin settings",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Anthropic managed infrastructure, no outside model vendor",
                    proval: "Only the model endpoint you configure",
                },
                { label: "Source code", competitor: "Closed source", proval: "Open source" },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitHub Enterprise Server", competitor: true, proval: false },
                { label: "GitLab", competitor: false, proval: true },
                { label: "Forgejo, Gitea, Codeberg", competitor: false, proval: true },
            ],
        },
        {
            title: "Pull request review",
            rowList: [
                { label: "Review summary", competitor: true, proval: true },
                { label: "Inline comments with code suggestions", competitor: true, proval: true },
                {
                    label: "Verification pass on findings",
                    competitor: "Dedicated verify stage filters false positives",
                    proval: "Not a separate documented stage",
                },
                {
                    label: "Severity labels",
                    competitor: "Important, Nit, Pre-existing",
                    proval: "Severity, reason, code suggestion",
                },
                {
                    label: "Review effort levels",
                    competitor: "Quick, Standard, Deep",
                    proval: "Reasoning effort per repository",
                },
                {
                    label: "Review on a trigger comment",
                    competitor: "@claude review",
                    proval: "@proval review",
                },
                {
                    label: "Skip drafts and forks",
                    competitor: "Automatic reviews skip both",
                    proval: "Ignore draft pull requests",
                },
                {
                    label: "Configuration",
                    competitor: "REVIEW.md and CLAUDE.md in the repository",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                {
                    label: "Analytics",
                    competitor: "Cost, PR counts, findings by severity",
                    proval: "Token usage per model and repository",
                },
                {
                    label: "Setup in the repository",
                    competitor: "Reviews run with no workflow file",
                    proval: "You deploy and connect the container",
                },
                {
                    label: "Autofix",
                    competitor: "Via PR Steward in the wider Claude Code product",
                    proval: false,
                },
                {
                    label: "Enterprise controls",
                    competitor: "SOC 2 Type 2, ISO 27001, DPA, SSO, SCIM",
                    proval: "Self-hosted, no SaaS compliance program",
                },
                {
                    label: "Self-controlled CI workflow",
                    competitor: "Separate GitHub Action, not the managed service",
                    proval: false,
                },
            ],
        },
    ],
    dataFlowList: [
        "Your GitHub repository",
        "Anthropic hosted review service",
        "Claude models, no third party model vendor",
    ],
    shortfallLead:
        "Claude Code Review is a managed GitHub service that verifies findings and ranks them by severity before posting. It also fixes the model and the host, so here is where it leads and where Proval still gives you a choice.",
    shortfallList: [
        {
            title: "Verification pass",
            body: "Several agents check candidate findings against the code and filter false positives before posting. Proval posts what the model returns, with no separate documented verification stage.",
        },
        {
            title: "Severity ranking",
            body: "Claude labels findings Important, Nit, or Pre-existing. Proval posts a severity, reason, and code suggestion for each inline comment.",
        },
        {
            title: "Managed operation",
            body: "An Owner turns it on in organization settings and reviews run with no workflow file. Proval is a container your team deploys, updates, and exposes to webhooks.",
        },
        {
            title: "Review levels and spend controls",
            body: "Quick, Standard, and Deep levels come with a monthly spend limit and cost analytics. Proval sets reasoning effort per repository and shows token use, with no named depth levels or credit cap.",
        },
        {
            title: "Enterprise controls",
            body: "SOC 2 Type 2, ISO 27001, a DPA, SSO, SCIM, audit logs, and GHES support are published. Proval is self-hosted with encrypted secrets and no SaaS compliance program.",
        },
        {
            title: "Autofix in the wider product",
            body: "PR Steward can push a fix for an Important finding, and the local command can apply findings in a session. Proval suggests code but never pushes commits.",
        },
    ],
    pickProvalList: [
        "Your code must stay on your network or reach only a model you configure",
        "You review on GitLab, Forgejo, Gitea, or Codeberg",
        "You want to self-host without a Team or Enterprise subscription and a seat minimum",
        "You want to choose the model per repository, including a local one",
    ],
    pickCompetitorList: [
        "Your repositories are on github.com or GitHub Enterprise Server and you already pay for Claude Team or Enterprise",
        "You want a managed reviewer with no workflow file to maintain",
        "You value a verification pass and severity ranking before comments post",
        "You need published certifications, a DPA, and a monthly spend cap",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Code Review docs", url: "https://code.claude.com/docs/en/code-review" },
        { label: "Costs", url: "https://code.claude.com/docs/en/code-review-costs" },
        { label: "Setup", url: "https://code.claude.com/docs/en/code-review-setup" },
        { label: "Customize", url: "https://code.claude.com/docs/en/code-review-customize" },
        { label: "Feature availability", url: "https://code.claude.com/docs/en/feature-availability" },
        { label: "Data usage", url: "https://code.claude.com/docs/en/data-usage" },
        { label: "Compliance", url: "https://trust.anthropic.com/compliance" },
        { label: "Pricing", url: "https://claude.com/pricing" },
    ],
    faqList: [
        {
            question: "Can I self-host Claude Code Review?",
            answer: "No. Reviews run on Anthropic infrastructure and do not route to self-hosted environments. The separate Claude Code GitHub Action runs in your own CI runners, but that is a different option. Proval is a container any team can host.",
        },
        {
            question: "Is there an open source alternative to Claude Code Review?",
            answer: "Yes. Proval is free, self-hosted, and AGPL-3.0. The managed service is proprietary under Anthropic terms, though Anthropic publishes a separate MIT licensed Agent SDK and an open source GitHub Action.",
        },
        {
            question: "Does Claude Code Review support GitLab or Forgejo?",
            answer: "No. The managed service covers GitHub repositories, including GitHub Enterprise Server and GitHub Enterprise Cloud with data residency. GitLab runs through a separate CI setup with an API key, and Forgejo is not listed. Proval reviews GitHub, GitLab, and Forgejo.",
        },
        {
            question: "Can I use my own LLM or API key with Claude Code Review?",
            answer: "No. Claude chooses the models and admin settings offer no model choice. The separate GitHub Action accepts an API key or Bedrock, Google Cloud, and Foundry credentials. Proval lets you pick a model endpoint per repository, including a local one.",
        },
        {
            question: "How much does Claude Code Review cost?",
            answer: "There is no flat price per review. Token usage bills through usage credits at standard API rates on top of a Team or Enterprise seat, and an Owner can cap monthly spend. With a frontier model a Proval review can cost as much, so measure your own token usage.",
        },
        {
            question: "Does Claude Code Review approve or block pull requests?",
            answer: "No. A review posts inline comments, a summary, and a check run but does not approve or block. A Claude Approvals policy can use the result to decide who must approve. Proval can approve pull requests when you turn it on.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
