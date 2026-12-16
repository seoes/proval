import type { Competitor } from "../competitorList";

export default {
    name: "Snyk Code",
    category: "code-quality",
    title: "AI Code Review Alternative to Snyk Code | Proval",
    description:
        "Snyk Code is a SaaS security scanner with no self-hosted server for new customers. Proval is a free AI reviewer you host with your own model, not a SAST tool.",
    heroLead: "The self-hosted AI review alternative to Snyk Code",
    intro: "Proval comments on pull requests, one of the places Snyk Code reports security findings, but Proval is not a SAST scanner with security rules or data flow analysis. It runs as one Docker container on your server and uses the model you choose, from a frontier API to a local model.",
    verdict:
        "Proval fits teams whose main job is general AI review of every change, with the model and the data under their own control, including Forgejo. Snyk Code fits teams whose main job is finding and fixing security vulnerabilities across a large estate, especially with GitLab, Bitbucket, Azure DevOps, and compliance requirements.",
    ogSubtitle: "AI pull request review you self-host with your own model.",
    summary: {
        pricing: "From $25/mo Team, 1,000 tests",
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
                    competitor: "From $25/mo Team with 1,000 Code tests",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "SaaS. No self-hosted server for new customers",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "Proprietary engine and Anthropic Claude",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Snyk SaaS, then model providers via AWS and GCP",
                    proval: "Only the model endpoint you configure",
                },
                {
                    label: "Source code",
                    competitor: "Closed source. Broker is a separate Apache-2.0 proxy",
                    proval: "Open source",
                },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitLab", competitor: "Enterprise only", proval: true },
                { label: "Forgejo, Gitea, Codeberg", competitor: false, proval: true },
                { label: "Bitbucket", competitor: true, proval: false },
                { label: "Azure DevOps", competitor: true, proval: false },
            ],
        },
        {
            title: "Security analysis",
            rowList: [
                { label: "SAST with data flow tracing", competitor: true, proval: false },
                { label: "Priority score and issue grouping", competitor: true, proval: false },
                { label: "Security rules across 19+ languages", competitor: true, proval: false },
                { label: "Vulnerability intelligence database", competitor: true, proval: false },
                { label: "Verified AI autofix with retries", competitor: true, proval: false },
                { label: "IDE plugins and CLI scanning", competitor: true, proval: false },
            ],
        },
        {
            title: "Pull request overlap",
            rowList: [
                {
                    label: "Feedback on a pull request",
                    competitor: "Security findings as PR checks",
                    proval: "Summary and inline comments with code suggestions",
                },
                { label: "Fix suggestions", competitor: true, proval: true },
                {
                    label: "Configuration",
                    competitor: ".snyk YAML excludes files, not individual findings",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Trust and compliance",
            rowList: [
                { label: "SOC 2 and ISO 27001", competitor: true, proval: false },
                { label: "GDPR alignment and DPA", competitor: true, proval: false },
                {
                    label: "Data residency regions",
                    competitor: "Enterprise only",
                    proval: "You choose where it runs",
                },
            ],
        },
    ],
    shortfallLead:
        "Snyk Code is a SAST scanner, not a general AI reviewer. Here is where the security platform is stronger, and where Proval still overlaps.",
    shortfallList: [
        {
            title: "SAST depth",
            body: "Snyk traces data flows from source to sink, scores issues by priority, and covers more than 19 languages. Proval has no built in security scanner or vulnerability rules.",
        },
        {
            title: "Verified autofix",
            body: "Snyk Agent Fix proposes a fix, checks it with the static engine, and retries when it fails. Proval suggests code in comments but never commits a fix.",
        },
        {
            title: "IDE and CLI",
            body: "Snyk scans in JetBrains, VS Code, Visual Studio, and the CLI before a pull request exists. Proval reviews only on the Git provider.",
        },
        {
            title: "Wider security platform",
            body: "Snyk also covers SCA, IaC, containers, secrets, and DAST in one subscription. Proval does none of those.",
        },
        {
            title: "Bitbucket and Azure DevOps",
            body: "Snyk lists both among its official SCM integrations, with GitLab on Enterprise. Proval covers GitHub, GitLab, and Forgejo today.",
        },
        {
            title: "Compliance controls",
            body: "Snyk offers SOC 2, ISO 27001, GDPR alignment, a DPA, and data residency. Proval publishes no certifications.",
        },
    ],
    pickProvalList: [
        "Your main job is general AI review of every pull request, not security scanning",
        "Your code must stay on your network or reach only a model you choose",
        "You use Forgejo, Gitea, or Codeberg",
        "You want to self-host without an Enterprise contract",
    ],
    pickCompetitorList: [
        "Your main job is finding and fixing security vulnerabilities",
        "You need data flow analysis, priority scoring, and verified autofix",
        "You use Bitbucket or Azure DevOps, or need GitLab on Enterprise",
        "You need SOC 2, ISO 27001, data residency, and a DPA",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Pricing", url: "https://snyk.io/plans/" },
        {
            label: "Snyk Code docs",
            url: "https://docs.snyk.io/scan-fix-and-prevent/scan-with-snyk/snyk-code",
        },
        {
            label: "Local Engine",
            url: "https://docs.snyk.io/scan-fix-and-prevent/scan-with-snyk/snyk-code/snyk-code-local-engine",
        },
        {
            label: "Broker",
            url: "https://docs.snyk.io/platform-administration/snyk-broker/snyk-broker",
        },
        {
            label: "SCM integrations",
            url: "https://docs.snyk.io/scm-integrations/organization-level-integrations",
        },
        {
            label: "Data handling",
            url: "https://docs.snyk.io/snyk-data-and-governance/how-snyk-handles-your-data",
        },
        {
            label: "Generative AI",
            url: "https://docs.snyk.io/snyk-data-and-governance/how-snyk-incorporates-generative-ai-into-the-platform",
        },
        {
            label: "Config file",
            url: "https://docs.snyk.io/scan-fix-and-prevent/prevent/policies/the-.snyk-file",
        },
    ],
    faqList: [
        {
            question: "Is Proval a replacement for Snyk Code?",
            answer: "No. Snyk Code is a static application security testing tool that finds and fixes security vulnerabilities. Proval is an AI reviewer that comments on any pull request change using a model you choose. They do different jobs and can run on the same repository.",
        },
        {
            question: "Is there an open source alternative to Snyk Code?",
            answer: "Yes. Proval is open source AI review software you run with Docker Compose, and it is not a SAST scanner. Snyk Broker is open source but only a proxy, and Snyk Code itself is commercial.",
        },
        {
            question: "Can I self-host Snyk Code?",
            answer: "No. New customers get SaaS. Broker is an Enterprise proxy that still sends code to Snyk, and the Local Engine is deprecated and closed to new deployments. Proval self-hosts with Docker Compose on any team's infrastructure.",
        },
        {
            question: "Does Snyk Code support GitLab?",
            answer: "Yes, but only on Enterprise. Self-managed GitLab needs a Broker connection from a private network and GitLab 9.5 or newer with API v4. Proval supports GitLab directly in any setup.",
        },
        {
            question: "Can I use Snyk Code with my own LLM or Ollama?",
            answer: "Not for the scanner or Agent Fix. Those use Snyk's engine and Anthropic Claude. An early access CLI Remediation Agent accepts a customer model including local Ollama, but that is not the main product. With Proval you choose the endpoint per repository.",
        },
        {
            question: "Does Snyk Code support Forgejo or Gitea?",
            answer: "No. Forgejo, Gitea, and Codeberg are not on Snyk's official SCM integration list. Proval supports Forgejo directly, and Gitea and Codeberg through the Forgejo compatible API.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
