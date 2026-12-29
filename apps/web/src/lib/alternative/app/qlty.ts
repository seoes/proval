import type { Competitor } from "../competitorList";

export default {
    name: "Qlty",
    category: "code-quality",
    title: "AI Code Review Alternative to Qlty | Proval",
    description:
        "Qlty, formerly Code Climate Quality, is a hosted linting and coverage platform. Proval is a free, open source AI reviewer you host yourself with your own model.",
    heroLead: "The self-hosted AI review alternative to Qlty",
    intro: "Proval posts a summary and inline comments on pull requests, much like the comments Qlty posts from its static analysis. Qlty is a hosted code quality and coverage platform with linting, quality gates, and a free CLI, while Proval is an AI reviewer you host yourself on GitHub, GitLab, and Forgejo.",
    verdict:
        "Proval is for teams that want an AI reviewer they own, can point at any model endpoint, and can run on Forgejo or Gitea. Qlty is for teams that want one hosted platform for linting, coverage, security scanning, and quality gates on GitHub, and many teams run both.",
    ogSubtitle: "Self-hosted AI pull request review you run with your own model.",
    summary: {
        pricing: "$20 per contributor/month",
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
                    competitor: "$20 per contributor/month on annual billing, $24 monthly",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Who counts as a seat",
                    competitor: "Unique user or bot by GitHub login in a rolling 30 days",
                    proval: "No seat charge",
                },
                {
                    label: "Usage limits",
                    competitor: "Metered analysis minutes, then $0.01 per extra minute",
                    proval: "No analysis minute meter",
                },
                {
                    label: "Hosting",
                    competitor: "SaaS on AWS. No self-hosted Qlty Cloud edition",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Free for open source",
                    competitor: "Free public repos and qualifying open source projects",
                    proval: "Free and open source",
                },
                {
                    label: "Source code",
                    competitor: "Cloud proprietary. CLI is BSL 1.1 Fair Source",
                    proval: "Open source",
                },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                {
                    label: "GitLab pull request review",
                    competitor: false,
                    proval: true,
                },
                {
                    label: "Forgejo, Gitea, Codeberg",
                    competitor: false,
                    proval: true,
                },
                {
                    label: "Run in GitLab CI",
                    competitor: true,
                    proval: false,
                },
                {
                    label: "Bitbucket and Azure DevOps",
                    competitor: "CLI only",
                    proval: false,
                },
            ],
        },
        {
            title: "Code quality and coverage",
            rowList: [
                { label: "Linting and autoformatting", competitor: true, proval: false },
                {
                    label: "Security scanning, SAST and SCA",
                    competitor: true,
                    proval: false,
                },
                {
                    label: "Secrets and IaC scanning",
                    competitor: true,
                    proval: false,
                },
                {
                    label: "Coverage and diff coverage tracking",
                    competitor: true,
                    proval: false,
                },
                {
                    label: "Quality gates and PR approval",
                    competitor: true,
                    proval: "Optional approval, no quality gates",
                },
                { label: "Trends, hotspots, churn", competitor: true, proval: false },
                {
                    label: "IDE, Git hooks, browser extension",
                    competitor: true,
                    proval: false,
                },
                {
                    label: "Automatic coverage setup agent",
                    competitor: true,
                    proval: false,
                },
            ],
        },
        {
            title: "Pull request review and AI",
            rowList: [
                { label: "Posts on pull requests", competitor: true, proval: true },
                { label: "Summary and inline comments", competitor: true, proval: true },
                {
                    label: "Code suggestions",
                    competitor: "AI autofixes for lint issues",
                    proval: "Code suggestions in inline comments",
                },
                {
                    label: "LLM driven review",
                    competitor: "Static analysis leads, LLMs explain fixes",
                    proval: "Proval reviews with a language model",
                },
                {
                    label: "Bring your own model or key",
                    competitor: false,
                    proval: true,
                },
                { label: "Review on a trigger comment", competitor: false, proval: true },
                {
                    label: "Configuration",
                    competitor: ".qlty/qlty.toml in each repository",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
    ],
    shortfallLead:
        "Qlty is a code quality and coverage platform, not an AI reviewer. Here is where it is stronger, and where Proval still overlaps.",
    shortfallList: [
        {
            title: "One quality platform",
            body: "Qlty bundles linting, formatting, SAST, SCA, secrets and IaC scanning, duplication, and complexity in one hosted service. Proval has no linters or security scanners.",
        },
        {
            title: "Coverage and quality gates",
            body: "Qlty tracks line and diff coverage, posts coverage comments, and applies quality gates and pull request approval on all plans. Proval has no coverage or gate product.",
        },
        {
            title: "Free Rust CLI",
            body: "The Qlty CLI runs linters locally and in CI, autoformats and fixes code, and is free for everyone. Proval has no CLI and reviews only on the Git provider.",
        },
        {
            title: "Trends, IDE, and hooks",
            body: "Qlty adds project trends, hotspots, churn reporting, IDE integration, Git hooks, and a browser extension. Proval only reviews on the Git provider.",
        },
        {
            title: "Code Climate migration path",
            body: "Qlty grew out of Code Climate Quality and ships qlty config migrate to convert .codeclimate.yml into .qlty/qlty.toml. Proval has no equivalent importer.",
        },
        {
            title: "Trust attestations",
            body: "Qlty reports SOC 2 Type II, annual penetration testing, and a published subprocessor list. Proval instead keeps code on infrastructure you run.",
        },
    ],
    pickProvalList: [
        "You want an AI pull request reviewer you host and own",
        "You use Forgejo, Gitea, or Codeberg",
        "You want to choose the model per repository, including a local endpoint",
        "You need pull request review on GitLab, where Qlty offers only the CLI",
    ],
    pickCompetitorList: [
        "You want linting, formatting, coverage, and security scanning in one tool",
        "You need quality gates and pull request approval on GitHub",
        "You want a free CLI that runs linters locally and in CI",
        "You need trends, hotspots, IDE integration, or a browser extension",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Pricing", url: "https://qlty.sh/pricing" },
        { label: "Plans and features", url: "https://docs.qlty.sh/cloud/billing/plans" },
        { label: "Git hosts and AI", url: "https://docs.qlty.sh/cloud/faq" },
        { label: "Data usage", url: "https://docs.qlty.sh/cloud/data-usage" },
        { label: "Security", url: "https://docs.qlty.sh/cloud/security" },
        {
            label: "CLI license",
            url: "https://github.com/qltysh/qlty/blob/main/LICENSE.md",
        },
        { label: "Migration and config", url: "https://docs.qlty.sh/migration/guide" },
        {
            label: "Code Climate spin-out",
            url: "https://www.codeclimate.com/blog/code-climate-quality-is-now-qlty-software",
        },
    ],
    faqList: [
        {
            question: "Does Qlty still exist after Code Climate?",
            answer: "Yes. Code Climate Quality was spun out as Qlty Software in November 2024, and the product is now Qlty Cloud plus the Qlty CLI. The current Code Climate company sells a different engineering intelligence product called Velocity, so it is not the same tool.",
        },
        {
            question: "Is Qlty an AI code reviewer?",
            answer: "No. Qlty's automated review is driven by static analysis rules and linters, and language models are used for optional autofixes and explanations. Proval writes its review with a language model you choose.",
        },
        {
            question: "Can I self-host Qlty?",
            answer: "No hosted server is offered. Qlty Cloud runs on AWS. You can run the free Qlty CLI on your own machine or CI runner, but pull request review, coverage tracking, and the dashboard stay in Qlty Cloud. Proval is one Docker image you host yourself.",
        },
        {
            question: "Is there an open source alternative to Qlty?",
            answer: "Yes. Proval is free, AGPL-3.0, and self-hosted. The Qlty CLI source is public but licensed BSL 1.1 Fair Source, which its license says is not an open source license until December 10, 2028.",
        },
        {
            question: "Does Qlty support GitLab or Forgejo?",
            answer: "Not for pull request review. Qlty Cloud integrates with GitHub Cloud only. You can run the CLI in GitLab CI, but there is no GitLab, Forgejo, or Gitea app. Proval reviews pull requests on GitHub, GitLab, Forgejo, Gitea, and Codeberg.",
        },
        {
            question: "Can I use my own LLM or API key with Qlty?",
            answer: "No option is documented. Autofixes and explanations use OpenAI, automatic coverage setup uses Anthropic, and AI features are opt-in. Proval lets each repository choose its own model endpoint, including a local one.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
