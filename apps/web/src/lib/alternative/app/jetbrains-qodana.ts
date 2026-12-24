import type { Competitor } from "../competitorList";

export default {
    name: "Qodana",
    category: "code-quality",
    title: "AI Code Review Alternative to Qodana | Proval",
    description:
        "Qodana runs JetBrains inspections in CI and bills per contributor. Proval is an open source AI reviewer you host with your own model, not a static analyzer.",
    heroLead: "The self-hosted AI review alternative to Qodana",
    intro: "Proval posts a summary and inline comments on pull requests, much like the pull request analysis Qodana runs in CI, but it reviews with a language model instead of deterministic rules. Qodana checks code quality with JetBrains inspections and gates merges in CI, while Proval is an AI reviewer you host yourself on GitHub, GitLab, and Forgejo.",
    verdict:
        "Proval is for teams that want an AI reviewer they own, can point at any model endpoint, and can run on Forgejo or Gitea without a license deal. Qodana is for teams that need deterministic static analysis across many languages, code coverage, and auditable CI quality gates, and many teams run both.",
    ogSubtitle: "Self-hosted AI pull request review you run with your own model.",
    summary: {
        pricing: "$5 to $18 per contributor/month",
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
                    competitor: "$5 to $18 per contributor/month, 3 minimum",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Billing basis",
                    competitor: "Per active contributor, bots count as contributors",
                    proval: "No seat, contract, or license deal",
                },
                {
                    label: "Free tier",
                    competitor: "Community linters, limited languages",
                    proval: "Free software, AGPL-3.0",
                },
                {
                    label: "Hosting",
                    competitor: "Linters in your CI. Cloud reports are SaaS",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Self-hosted server",
                    competitor: "Custom quote, 5 contributor minimum",
                    proval: "Self-hosted with Docker Compose, no license deal",
                },
                {
                    label: "Bring your own model",
                    competitor: "No model endpoint or BYOK setting",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Your CI. Reports and license data to Qodana Cloud",
                    proval: "Only the model endpoint you configure",
                },
                {
                    label: "Source code",
                    competitor: "Proprietary. CLI and action are Apache 2.0",
                    proval: "Open source",
                },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitLab", competitor: true, proval: true },
                {
                    label: "GitLab self-managed",
                    competitor: "Native component must be mirrored first",
                    proval: true,
                },
                {
                    label: "Forgejo, Gitea, Codeberg",
                    competitor: "Not in the CI integration list",
                    proval: true,
                },
                { label: "Bitbucket Cloud", competitor: true, proval: false },
                { label: "Azure DevOps", competitor: true, proval: false },
            ],
        },
        {
            title: "Static analysis and quality gates",
            rowList: [
                { label: "Bugs and code smells", competitor: true, proval: false },
                { label: "60 plus languages and IDE inspections", competitor: true, proval: false },
                { label: "Quality gates and merge blocking", competitor: true, proval: false },
                { label: "Code coverage thresholds", competitor: true, proval: false },
                { label: "Baseline and quick-fix PRs", competitor: true, proval: false },
                {
                    label: "License audit and taint analysis",
                    competitor: "Ultimate Plus",
                    proval: false,
                },
                { label: "IDE and report viewers", competitor: true, proval: false },
            ],
        },
        {
            title: "Pull request review and AI",
            rowList: [
                { label: "Posts on pull requests", competitor: true, proval: true },
                {
                    label: "Summary and inline comments with code suggestions",
                    competitor: false,
                    proval: true,
                },
                { label: "Replies in review threads", competitor: false, proval: true },
                { label: "Choose the model per repository", competitor: false, proval: true },
                { label: "Comment and labels on new issues", competitor: false, proval: true },
                {
                    label: "Configuration",
                    competitor: "qodana.yaml in each repository",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
    ],
    shortfallLead: "Qodana does a different job. Here is where it is stronger, and where Proval still overlaps.",
    shortfallList: [
        {
            title: "Static analysis across languages",
            body: "Qodana runs JetBrains inspections over 60 plus languages and finds bugs and code smells with rules that cite each finding. Proval has no linters or security scanners.",
        },
        {
            title: "Auditable quality gates",
            body: "Qodana fails a build on problem counts, severity or coverage thresholds, and license findings, and GitHub can block a merge on the status check. Proval has optional approval but no quality gate.",
        },
        {
            title: "Baseline and quick-fix PRs",
            body: "Qodana separates new problems with a baseline and can open quick-fix PRs on paid plans. Proval suggests code in comments but never pushes commits.",
        },
        {
            title: "Coverage and security checks",
            body: "Ultimate adds code coverage. Ultimate Plus adds license audit, taint analysis, and a vulnerability checker. Proval does none of this.",
        },
        {
            title: "IDE and CI integrations",
            body: "Reports open in JetBrains IDEs, VS Code, and Cursor, and Qodana integrates with Bitbucket Cloud, Azure Pipelines, CircleCI, Jenkins, and TeamCity. Proval works on the Git provider only.",
        },
        {
            title: "Compliance posture",
            body: "JetBrains holds SOC 2 Type II and is GDPR compliant, with a published DPA. Proval is software you host, so attestations depend on your own infrastructure.",
        },
    ],
    pickProvalList: [
        "You want an AI pull request reviewer you host and own",
        "You use Forgejo, Gitea, or Codeberg",
        "You want to choose the model per repository, including a local endpoint",
        "You want PR review without a license deal or contributor minimum",
    ],
    pickCompetitorList: [
        "You need deterministic static analysis across many languages",
        "You want auditable quality gates and merge blocking in CI",
        "You need code coverage, baseline, license audit, or taint analysis",
        "You want IDE inspections, quick-fix PRs, or Bitbucket and Azure Pipelines",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Pricing", url: "https://www.jetbrains.com/qodana/buy/" },
        { label: "Editions", url: "https://www.jetbrains.com/help/qodana/pricing.html" },
        { label: "Self-hosted", url: "https://www.jetbrains.com/help/qodana/shl-introduction.html" },
        { label: "CI and Git providers", url: "https://www.jetbrains.com/help/qodana/ci.html" },
        { label: "Config", url: "https://www.jetbrains.com/help/qodana/configuration-reference.html" },
        { label: "Overview", url: "https://www.jetbrains.com/help/qodana/about-qodana.html" },
        { label: "Features", url: "https://www.jetbrains.com/help/qodana/features.html" },
        {
            label: "Community license",
            url: "https://www.jetbrains.com/legal/docs/agreements/qodana/community-linters/",
        },
    ],
    faqList: [
        {
            question: "Can I self-host Qodana?",
            answer: "Yes for the analysis, which always runs in your own CI. The Qodana Self-Hosted server is different. It is custom priced, needs a license request, and has a five contributor minimum, with Docker Swarm or Kubernetes Helm deployment.",
        },
        {
            question: "Is there an open source alternative to Qodana?",
            answer: "Yes. Proval is AGPL-3.0 and self-hosted. Qodana itself is proprietary. Its CLI and GitHub action are Apache 2.0, but the analyzer and Cloud server are not, and the free Community linters are governed by a JetBrains agreement.",
        },
        {
            question: "Is Qodana an AI code reviewer?",
            answer: "No. Qodana's inspections and quick-fixes are rule based, with no LLM in the review path and no model endpoint. JetBrains BYOK applies to AI Assistant and Air, which are separate products. Proval is an AI pull request reviewer you host yourself.",
        },
        {
            question: "Does Qodana support GitLab?",
            answer: "Yes. GitLab CI/CD is a native integration, and JetBrains documents self-managed GitLab with a mirrored CI component.",
        },
        {
            question: "Does Qodana support Forgejo or Gitea?",
            answer: "No. Neither appears in the Qodana CI integration list. Proval supports Forgejo directly, and Gitea and Codeberg through the Forgejo compatible API.",
        },
        {
            question: "Is Proval cheaper than Qodana?",
            answer: "Not always. Qodana Community is free and Ultimate starts at $5 per active contributor per month on annual billing. Proval is free software, but you pay for your own LLM use, and a frontier model review can cost as much as a SaaS review. Measure your own usage.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
