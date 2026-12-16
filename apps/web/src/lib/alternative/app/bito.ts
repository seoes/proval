import type { Competitor } from "../competitorList";

export default {
    name: "Bito",
    category: "ai-review",
    title: "Open Source, Self-Hosted Bito Alternative | Proval",
    description:
        "Bito's self-hosted agent still calls Bito cloud, and Bito picks the model. Proval is a free, open source reviewer you host with your own model, Forgejo too.",
    heroLead: "The Bito alternative you host yourself",
    intro: "Proval reviews pull requests the way Bito does, with summaries, inline comments, and thread replies. It runs as one Docker container on your server and uses the model you choose, with no Bito account, access key, or vendor cloud broker required.",
    verdict:
        "Proval is for teams whose code must stay under their control, who want to bring their own model without an Enterprise plan, or who run Forgejo. Bito is for teams that want reviews in the IDE and CLI, built in static analysis and secret scanning, and a managed service with analytics.",
    ogSubtitle: "Open source Bito alternative you self host with your own model.",
    summary: {
        pricing: "$12/seat/mo annual, $15 monthly",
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
                    competitor: "$12/seat/mo annual, $15 monthly on Team",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Line overage",
                    competitor: "$5 per 1,000 lines above 5,000 per seat",
                    proval: "No per line fee. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "Cloud, or self-hosted as a $5/seat/month add-on",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Self-hosted agent",
                    competitor: "Broker that still calls Bito cloud",
                    proval: "One image, no vendor key or cloud broker",
                },
                {
                    label: "Model",
                    competitor: "Chosen by Bito, no BYOK for reviews",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Bito cloud, then OpenAI, Anthropic, and Google",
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
                { label: "GitLab Self-Managed", competitor: true, proval: true },
                { label: "Bitbucket Cloud and Self-Managed", competitor: true, proval: false },
                { label: "Forgejo, Gitea, Codeberg", competitor: false, proval: true },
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
                { label: "Incremental reviews on new commits", competitor: true, proval: false },
                { label: "Comment on new issues", competitor: "Not documented", proval: true },
                {
                    label: "Configuration",
                    competitor: ".bito.yaml in each repository",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                { label: "IDE and CLI reviews", competitor: true, proval: false },
                { label: "Static analysis, linters, secret scanning", competitor: true, proval: false },
                { label: "Apply suggestions with one click", competitor: true, proval: false },
                {
                    label: "Analytics",
                    competitor: "PRs, issues, and lines reviewed",
                    proval: "Token usage per model and repository",
                },
                { label: "Code graph and repository index", competitor: true, proval: false },
                { label: "Learning from feedback", competitor: true, proval: false },
                { label: "SOC 2 Type II", competitor: true, proval: false },
            ],
        },
    ],
    shortfallLead:
        "Bito is a direct AI pull request reviewer with more surface than Proval. Here is where it pulls ahead, and where Proval still fits.",
    shortfallList: [
        {
            title: "IDE and CLI reviews",
            body: "Bito reviews in VS Code, JetBrains, Cursor, Windsurf, and the terminal before a pull request exists. Proval reviews only on the Git provider.",
        },
        {
            title: "Static analysis and scanning",
            body: "Bito runs fb_infer, Ruff, mypy, ESLint, secret scanning, and dependency checks with Snyk next to the AI review. Proval has no built in linters or scanners.",
        },
        {
            title: "Apply with one click",
            body: "Bito adds accepted suggestions to the pull request as a new commit. Proval suggests code but never pushes commits.",
        },
        {
            title: "Analytics and learning",
            body: "Bito tracks pull requests reviewed, issues found, and lines reviewed, and learns from feedback. Proval shows token usage per model and repository only.",
        },
        {
            title: "Code context and graph",
            body: "Bito uses symbol indexing, abstract syntax trees, and embeddings, with an optional AI Architect knowledge graph. Proval reads the pull request without an index.",
        },
        {
            title: "Bitbucket and compliance",
            body: "Bito supports Bitbucket cloud and self-managed and is SOC 2 Type II. Proval covers GitHub, GitLab, and Forgejo and claims no certification.",
        },
    ],
    pickProvalList: [
        "Your code must stay on your network without a vendor cloud broker",
        "You want to bring your own model on any plan, including a local endpoint",
        "You run Forgejo, Gitea, or Codeberg",
        "You want open source software with no seat fee or usage overage",
    ],
    pickCompetitorList: [
        "You want reviews in the IDE and CLI before a pull request exists",
        "You want static analysis, linters, and secret scanning in one tool",
        "You need Bitbucket or SOC 2 Type II compliance",
        "You want a managed service with analytics and one click apply",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Pricing", url: "https://bito.ai/pricing" },
        { label: "Billing and plans", url: "https://docs.bito.ai/help/billing-and-plans/overview" },
        { label: "Code review overview", url: "https://docs.bito.ai/ai-code-reviews-in-git/overview.md" },
        {
            label: "Self-hosted agent config",
            url: "https://docs.bito.ai/ai-code-reviews-in-git/install-run-as-a-self-hosted-service/agent-configuration-bito-cra.properties-file.md",
        },
        { label: "Privacy and security", url: "https://docs.bito.ai/privacy-and-security.md" },
        {
            label: "Custom LLM configuration",
            url: "https://docs.bito.ai/ai-architect/installation/install-ai-architect-self-hosted/custom-llm-configuration.md",
        },
        {
            label: "Repo config file",
            url: "https://docs.bito.ai/ai-code-reviews-in-git/agent-settings/repo-level-settings.md",
        },
        { label: "Open source wrapper repo", url: "https://github.com/gitbito/CodeReviewAgent" },
    ],
    faqList: [
        {
            question: "Is there an open source alternative to Bito?",
            answer: "Yes. Proval is an open source AI code review agent you run with Docker Compose. It reviews pull requests on GitHub, GitLab, and Forgejo using a model endpoint you configure. Bito itself is proprietary, and its MIT licensed repository only holds wrapper scripts and a GitHub Action.",
        },
        {
            question: "Can I self-host Bito?",
            answer: "Yes, on the Professional plan for $5 per seat per month, or on Enterprise. The agent runs in your infrastructure but still needs a Bito Access Key and sends review context to Bito cloud and then to an outside model provider. Proval runs as one image with no vendor key or broker.",
        },
        {
            question: "Can I use Bito with my own LLM or a local model?",
            answer: "Not for pull request reviews on standard paid plans. Bito documents BYOK and local OpenAI compatible endpoints for the separate AI Architect product, and an Enterprise plan is required to feed its graph into reviews. Proval accepts any OpenAI compatible or Anthropic endpoint on every plan.",
        },
        {
            question: "Does Bito support Forgejo or Gitea?",
            answer: "No. Neither is listed for AI Code Reviews. Proval supports Forgejo directly, and Gitea and Codeberg through the Forgejo compatible API.",
        },
        {
            question: "Does Bito support GitLab?",
            answer: "Yes. GitLab cloud and GitLab Self-Managed are both listed integrations. Proval supports GitLab as well, alongside GitHub and Forgejo.",
        },
        {
            question: "Is Proval cheaper than Bito?",
            answer: "Proval has no seat fee. Bito Team is $12 per seat per month billed annually, plus $5 per 1,000 lines above 5,000 lines per seat. Proval cost is your own model spend, so a frontier model can cost as much as a Bito review.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
