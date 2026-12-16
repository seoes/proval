import type { Competitor } from "../competitorList";

export default {
    name: "Codacy",
    category: "code-quality",
    title: "AI Code Review Alternative to Codacy | Proval",
    description:
        "Codacy is a hosted scanning platform, and self-hosting needs a license. Proval is a free, open source AI reviewer you host with your own model, Forgejo too.",
    heroLead: "The self-hosted AI review alternative to Codacy",
    intro: "Proval reviews pull requests with a summary, inline comments, and thread replies, the same AI review layer Codacy adds on top of its scanners. The difference is that Codacy is a hosted code quality and security platform with static analysis, coverage, and merge gates, while Proval is only an AI reviewer you run yourself with the model you choose.",
    verdict:
        "Proval is for teams that want to host the AI reviewer themselves, use Forgejo or Gitea, or choose the model per repository. Codacy is for teams that want rule based scanning, SAST, coverage tracking, merge gates, and compliance reporting in one hosted platform.",
    ogSubtitle: "Open source AI review alternative to Codacy you host with your own model.",
    summary: {
        pricing: "$18 to $21 per dev/month",
        pullRequest: true,
        issue: false,
        dataOwnership: false,
        ownModel: false,
        openSource: false,
        gitProviderList: ["github", "gitlab", "bitbucket"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "$18 per dev per month billed yearly, $21 monthly",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "SaaS on AWS. Self-hosting needs a license and sales",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "Enterprise OpenAI via Amazon Bedrock, no BYOK",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Codacy cloud on AWS, then OpenAI via Bedrock",
                    proval: "Only the model endpoint you configure",
                },
                {
                    label: "Source code",
                    competitor: "Closed source. CLI and Helm chart are separate OSS projects",
                    proval: "Open source",
                },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                {
                    label: "GitLab",
                    competitor: "SaaS. Self-managed needs the self-hosted edition",
                    proval: true,
                },
                { label: "Forgejo, Gitea, Codeberg", competitor: false, proval: true },
                { label: "Bitbucket", competitor: true, proval: false },
            ],
        },
        {
            title: "Pull request review",
            rowList: [
                { label: "Inline comments with code suggestions", competitor: true, proval: true },
                {
                    label: "Review timing",
                    competitor: "On pull request open or on demand",
                    proval: "Off, First push, Every push, trigger word, branch allow list",
                },
                {
                    label: "Configuration",
                    competitor: ".codacy.yml in each repository",
                    proval: "Repository settings in the dashboard",
                },
                { label: "Learns from closed pull requests", competitor: true, proval: false },
                { label: "Reads a Jira or Linear ticket", competitor: true, proval: false },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                {
                    label: "Static analysis, SAST, SCA, secrets, IaC",
                    competitor: "Yes, 49 languages and over 12k scan rules",
                    proval: false,
                },
                { label: "Coverage tracking and merge gates", competitor: true, proval: false },
                { label: "IDE plugins, local CLI, agent Guardrails", competitor: true, proval: false },
                { label: "SOC 2 Type II and GDPR", competitor: true, proval: "Not claimed" },
            ],
        },
    ],
    dataFlowList: ["Your Git provider", "Codacy cloud on AWS", "OpenAI via Amazon Bedrock"],
    shortfallLead:
        "Codacy is a different category of product. It is a hosted code quality and security platform whose AI review sits on top of rule based scanners, so here is where it is stronger and where Proval still overlaps.",
    shortfallList: [
        {
            title: "Static analysis and SAST",
            body: "Codacy scans 49 languages with over 12k rules and adds SAST, SCA, secrets, and IaC scanning. Proval has no built in scanners and relies on your own CI.",
        },
        {
            title: "Coverage and merge gates",
            body: "Codacy tracks test coverage across files and pull requests and can block a merge that fails its quality gates. Proval has no gates or coverage tracking.",
        },
        {
            title: "IDE, CLI, and Guardrails",
            body: "Codacy offers VS Code and JetBrains plugins, a local analysis CLI, and MCP Guardrails for coding agents. Proval reviews only on the Git provider.",
        },
        {
            title: "Compliance reporting",
            body: "Codacy publishes SOC 2 Type II and GDPR status and offers audit logs, SSO, and SBOM exports on Business. Proval makes no such claims.",
        },
        {
            title: "Learns from your history",
            body: "The AI Reviewer reads recently closed pull requests and pulls context from a Jira or Linear ticket. Proval reads the pull request and its own earlier findings, nothing more.",
        },
        {
            title: "A managed service",
            body: "Codacy installs as an app and runs scans on its own AWS infrastructure. Proval is a container you deploy, update, and expose to webhooks.",
        },
    ],
    pickProvalList: [
        "Your code must stay on your network or reach only a model you trust",
        "You use Forgejo, Gitea, or Codeberg",
        "You want to self-host without a license or sales contract",
        "You want to choose the model per repository and pay the provider directly",
    ],
    pickCompetitorList: [
        "You want static analysis, SAST, and coverage gates in one platform",
        "You need IDE plugins, a local CLI, and agent Guardrails",
        "You need SOC 2 Type II reporting and SSO",
        "You want a hosted service with nothing to deploy",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Pricing", url: "https://www.codacy.com/pricing" },
        { label: "AI Reviewer", url: "https://docs.codacy.com/codacy-ai/codacy-ai/" },
        {
            label: "Git providers",
            url: "https://docs.codacy.com/faq/general/which-platforms-and-technologies-does-codacy-support/",
        },
        { label: "Self-hosted", url: "https://docs.codacy.com/chart/" },
        {
            label: "Self-hosted features",
            url: "https://docs.codacy.com/chart/whats-available-on-codacy-self-hosted/",
        },
        { label: "Trust center", url: "https://www.codacy.com/trust-center" },
        {
            label: "Configuration",
            url: "https://docs.codacy.com/repositories-configure/codacy-configuration-file/",
        },
        { label: "AI info", url: "https://www.codacy.com/ai-info" },
    ],
    faqList: [
        {
            question: "Is there an open source alternative to Codacy?",
            answer: "Yes. Proval is a free, open source AI pull request reviewer you run with Docker Compose. It replaces only Codacy's AI review layer, not its scanners or gates. Codacy's CLI and Helm chart are open source, but the platform is not.",
        },
        {
            question: "Can I self-host Codacy?",
            answer: "Only through a license and a sales conversation. Codacy Self-hosted is a Kubernetes or MicroK8s install from a Helm chart with an external PostgreSQL server, and it is not listed on the public pricing page. Proval self-hosts as one Docker image without a contract.",
        },
        {
            question: "Is Codacy a code review tool or a code quality platform?",
            answer: "Codacy is a hosted code quality and application security platform with an AI pull request reviewer on top of rule based scanners. Proval is only an AI reviewer. If you need SAST, coverage gates, or a security dashboard, Codacy is the better fit.",
        },
        {
            question: "Can I use Codacy with my own LLM?",
            answer: "No option is documented for the AI Reviewer. It uses enterprise OpenAI models through Amazon Bedrock. Proval lets you pick an OpenAI compatible or Anthropic Messages endpoint per repository.",
        },
        {
            question: "Which Git providers does Codacy support?",
            answer: "GitHub.com, GitLab SaaS, and Bitbucket Cloud on Codacy Cloud. GitLab Self-managed needs Codacy Self-hosted. Forgejo and Gitea are not listed. Proval supports GitHub, GitLab, and Forgejo directly, and Gitea and Codeberg through the Forgejo compatible API.",
        },
        {
            question: "Is Proval cheaper than Codacy?",
            answer: "Not always. Proval has no seat price, but with a frontier model a review can cost about as much as a Codacy seat. The Proval dashboard shows token use per model and repository so you can measure your own cost.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
