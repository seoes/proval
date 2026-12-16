import type { Competitor } from "../competitorList";

export default {
    name: "Semgrep",
    category: "code-quality",
    title: "AI Code Review Alternative to Semgrep | Proval",
    description:
        "Semgrep is a security scanning platform billed per contributor. Proval is a free AI reviewer you self-host with your own model on GitHub, GitLab, and Forgejo.",
    heroLead: "The self-hosted AI review alternative to Semgrep",
    intro: "Proval, like Semgrep, posts AI comments on pull requests and explains suggested changes. The difference is that Semgrep is a security scanning platform and Proval is a reviewer you host yourself with a model you choose.",
    verdict:
        "Proval fits teams that want a self-hosted AI reviewer with their own model and no seat bill. Semgrep is the better choice when you need SAST, dependency and secrets scanning, or merge blocking security policies, because Proval does none of that.",
    ogSubtitle: "Self-hosted AI pull request reviewer, not a replacement for SAST.",
    summary: {
        pricing: "$30 per contributor",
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
                    competitor: "$30 per contributor per month for Code",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Free tier",
                    competitor: "10 contributors, 10 private repos",
                    proval: "No contributor or repo cap",
                },
                {
                    label: "Seat definition",
                    competitor: "Anyone with a commit to a scanned private repo in 90 days",
                    proval: "No seat concept",
                },
                {
                    label: "Hosting",
                    competitor: "Hosted platform, dedicated infra needs Enterprise",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "Semgrep managed, own key needs Enterprise",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Multimodal sends file contents to model vendors",
                    proval: "Only the model endpoint you configure",
                },
                {
                    label: "Source code",
                    competitor: "Proprietary, separate LGPL 2.1 CE engine",
                    proval: "Open source",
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
                { label: "Azure DevOps", competitor: true, proval: false },
            ],
        },
        {
            title: "Security scanning",
            rowList: [
                { label: "SAST and taint analysis", competitor: true, proval: false },
                { label: "Dependency and secrets scanning", competitor: true, proval: false },
                { label: "Merge blocking policies", competitor: true, proval: false },
                { label: "SBOM and reachability", competitor: true, proval: false },
            ],
        },
        {
            title: "Pull request review",
            rowList: [
                { label: "Comments on pull requests", competitor: true, proval: true },
                { label: "AI explanation of a finding", competitor: true, proval: true },
                { label: "Summary of the whole pull request", competitor: false, proval: true },
                { label: "Replies in review threads", competitor: false, proval: true },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                { label: "AI autofix pull requests", competitor: true, proval: false },
                { label: "IDE, CLI, and pre-commit", competitor: true, proval: false },
                { label: "Long term triage learnings", competitor: true, proval: false },
                { label: "Published SOC 2 Type II", competitor: true, proval: false },
            ],
        },
    ],
    shortfallLead:
        "Semgrep does a different job. Here is where its AppSec platform is stronger, and where Proval still overlaps.",
    shortfallList: [
        {
            title: "A full AppSec platform",
            body: "Semgrep bundles Code, Supply Chain, and Secrets with SBOMs, reachability, and license checks. Proval has no security scanner of any kind.",
        },
        {
            title: "Deep security analysis",
            body: "The Pro engine runs cross file and cross function taint analysis that finds issues rules alone miss. Proval reads a pull request and relies on the model.",
        },
        {
            title: "Merge blocking policies",
            body: "Semgrep can block a merge on findings and adds SSO, RBAC, and audit logs. Proval posts comments but has no policy engine.",
        },
        {
            title: "Autofix and learnings",
            body: "Semgrep Autofix opens a fix pull request, and AI Memories learn from triage decisions over time. Proval suggests code but never pushes commits or learns across reviews.",
        },
        {
            title: "IDE and CLI coverage",
            body: "Semgrep scans in VS Code, JetBrains, the terminal, and pre-commit before a pull request exists. Proval reviews only on the Git provider.",
        },
        {
            title: "Published compliance",
            body: "Semgrep publishes SOC 2 Type II status, DPA language, and zero data retention with its model vendors. Proval has none of those published.",
        },
    ],
    pickProvalList: [
        "You want an AI pull request reviewer you host yourself",
        "You use Forgejo, Gitea, or Codeberg, which Semgrep does not list",
        "You want to bring your own model on every plan, not just Enterprise",
        "You want AGPL-3.0 software and no seat based bill",
    ],
    pickCompetitorList: [
        "You need SAST, dependency, or secrets scanning",
        "You want merge blocking security policies and SBOMs",
        "You need IDE, CLI, and pre-commit coverage",
        "You want a hosted service with published SOC 2 status",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Pricing", url: "https://semgrep.dev/pricing" },
        { label: "SCM support", url: "https://docs.semgrep.dev/getting-started/scm-support" },
        { label: "Licensing", url: "https://docs.semgrep.dev/licensing" },
        { label: "Multimodal", url: "https://docs.semgrep.dev/semgrep-multimodal/overview" },
        { label: "Data privacy", url: "https://docs.semgrep.dev/semgrep-multimodal/privacy" },
        { label: "Bring your own key", url: "https://docs.semgrep.dev/whats-new" },
        { label: "Billing", url: "https://docs.semgrep.dev/usage-and-billing" },
        { label: "CE versus platform", url: "https://docs.semgrep.dev/semgrep-pro-vs-oss" },
    ],
    faqList: [
        {
            question: "Is Semgrep an AI code reviewer?",
            answer: "No. Semgrep is a security scanning platform that posts findings as pull request comments. Its AI layer, Semgrep Multimodal, triages and explains those findings. Proval is an AI reviewer for whole pull requests.",
        },
        {
            question: "Can I self host Semgrep?",
            answer: "Not on a published self serve plan. Dedicated infrastructure is an Enterprise contract item. The open source Semgrep CE engine runs locally, but it is a different product from Semgrep Code. Proval self hosts with Docker Compose on any team's server.",
        },
        {
            question: "Is Semgrep open source?",
            answer: "Partly. Semgrep Code, the AppSec platform, and Multimodal are proprietary. The separate Semgrep CE engine is LGPL 2.1. Proval is AGPL-3.0.",
        },
        {
            question: "Can I use my own model with Semgrep?",
            answer: "Only on Enterprise, or if you already had a key before the restriction. Team customers use Semgrep managed providers. Proval lets any team set an OpenAI compatible or Anthropic endpoint per repository.",
        },
        {
            question: "Does Semgrep support Forgejo or Gitea?",
            answer: "No. Its official list covers GitHub, GitLab, Bitbucket, and Azure DevOps. Proval supports Forgejo directly, with Gitea and Codeberg through the Forgejo compatible API.",
        },
        {
            question: "Is Proval cheaper than Semgrep?",
            answer: "Proval has no license fee, while Semgrep Code starts at $30 per contributor per month. Proval still pays for model tokens, and a frontier model review can cost as much as a SaaS review, so measure your own usage.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
