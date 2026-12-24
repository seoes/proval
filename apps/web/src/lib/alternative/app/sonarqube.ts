import type { Competitor } from "../competitorList";

export default {
    name: "SonarQube",
    category: "code-quality",
    title: "AI Code Review Alternative to SonarQube | Proval",
    description:
        "SonarQube checks code with static analysis rules. Proval is a free, open source AI reviewer you host with your own model on GitHub, GitLab, and Forgejo.",
    heroLead: "The self-hosted AI review alternative to SonarQube",
    intro: "Proval posts a summary and inline comments on pull requests, much like the PR decoration SonarQube posts from its analysis, but it reviews with a language model instead of deterministic rules. SonarQube verifies code with static analysis and quality gates, while Proval is an AI reviewer you host yourself on GitHub, GitLab, and Forgejo.",
    verdict:
        "Proval is for teams that want an AI reviewer they own, can point at any model endpoint, and can run on Forgejo or Gitea without a license contract. SonarQube is for teams that need deterministic static analysis, quality gates, and compliance reports, or an AI PR reviewer from the same vendor in Gitar, and many teams run both.",
    ogSubtitle: "Self-hosted AI pull request review you run with your own model.",
    summary: {
        pricing: "$34/mo Cloud, $720/yr Server",
        pullRequest: true,
        issue: false,
        dataOwnership: true,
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
                    competitor: "Cloud Team $34/mo. Server Developer $720/yr per instance.",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Billing basis",
                    competitor: "Cloud by private LOC per org. Server by LOC capacity per instance",
                    proval: "No seat, contract, or LOC meter",
                },
                {
                    label: "Hosting",
                    competitor: "Cloud is SaaS only. Server self-hosts under an annual LOC license",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Free self-hosted edition",
                    competitor: "Community Build is main branch only, no PR analysis",
                    proval: "Reviews pull requests",
                },
                {
                    label: "Bring your own model",
                    competitor: "Server Enterprise or Data Center, Cloud Enterprise",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Cloud in AWS, EU by default. Server on your infrastructure",
                    proval: "Only the model endpoint you configure",
                },
                {
                    label: "Source code",
                    competitor: "Proprietary. Community Build has an LGPL core, SSAL analyzers",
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
                    competitor: "Server, GitLab 17.5 or newer recommended",
                    proval: true,
                },
                {
                    label: "Forgejo, Gitea, Codeberg",
                    competitor: "Not in the official integration lists",
                    proval: true,
                },
                { label: "Bitbucket", competitor: true, proval: false },
                { label: "Azure DevOps", competitor: true, proval: false },
            ],
        },
        {
            title: "Static analysis and quality gates",
            rowList: [
                { label: "Bugs, smells, and code verification", competitor: true, proval: false },
                {
                    label: "Security rules and taint analysis",
                    competitor: "With Advanced Security subscription",
                    proval: false,
                },
                { label: "SCA and SBOM", competitor: "Advanced Security subscription", proval: false },
                { label: "Quality gates and merge blocking", competitor: true, proval: false },
                { label: "Compliance reports and portfolios", competitor: true, proval: false },
                { label: "IDE integration and MCP server", competitor: true, proval: false },
                {
                    label: "External database and high availability",
                    competitor: "PostgreSQL, MS SQL, Oracle. HA on Data Center",
                    proval: "SQLite in one Docker image",
                },
            ],
        },
        {
            title: "Pull request review and AI",
            rowList: [
                { label: "Posts on pull requests", competitor: true, proval: true },
                { label: "Summary and inline comments", competitor: true, proval: true },
                {
                    label: "AI generated fix suggestions",
                    competitor: "AI CodeFix on eligible issues",
                    proval: "Code suggestions in inline comments",
                },
                {
                    label: "AI pull request reviewer",
                    competitor: "Gitar is a separate product",
                    proval: "Proval is an AI PR reviewer",
                },
                {
                    label: "Configuration",
                    competitor: "sonar-project.properties with sonar. keys",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
    ],
    shortfallLead: "SonarQube does a different job. Here is where it is stronger, and where Proval still overlaps.",
    shortfallList: [
        {
            title: "Deterministic analysis",
            body: "SonarQube finds bugs, smells, vulnerabilities, and hotspots with rules that check data flow and control flow. Proval has no linters or security scanners.",
        },
        {
            title: "Quality gates and merge blocking",
            body: "SonarQube sets conditions on new or overall code, reports status to CI, and can block a merge when a gate fails. Proval has optional approval but no quality gate.",
        },
        {
            title: "Security and compliance",
            body: "With the Advanced Security subscription SonarQube adds taint analysis, SCA, and SBOM, plus portfolios and regulatory reports. Proval does none of this.",
        },
        {
            title: "IDE and MCP server",
            body: "SonarQube for IDE applies the same rules in the editor, and a server-hosted MCP server exposes analysis to agents. Proval reviews on the Git provider only.",
        },
        {
            title: "Data residency and attestations",
            body: "SonarQube Cloud offers EU or US hosting, and Sonar states ISO 27001 and SOC 2 Type II. Proval keeps code on your own infrastructure.",
        },
        {
            title: "An AI reviewer from the same vendor",
            body: "If you want AI PR review from Sonar, that product is Gitar, acquired in May 2026. It is separate from SonarQube Server and SonarQube Cloud.",
        },
    ],
    pickProvalList: [
        "You want an AI pull request reviewer you host and own",
        "You use Forgejo, Gitea, or Codeberg",
        "You want to choose the model per repository, including a local endpoint",
        "You want PR review without a license contract or LOC meter",
    ],
    pickCompetitorList: [
        "You need deterministic static analysis and quality gates",
        "You want security rules, taint analysis, SCA, and SBOM",
        "You need compliance reports, portfolios, or IDE integration",
        "You want an AI PR reviewer from the same vendor in Gitar",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Server pricing", url: "https://www.sonarsource.com/plans-and-pricing/sonarqube/" },
        { label: "Cloud pricing", url: "https://www.sonarsource.com/plans-and-pricing/sonarqube-cloud/" },
        {
            label: "Quality gates",
            url: "https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-gates/introduction-to-quality-gates/",
        },
        {
            label: "AI CodeFix and BYOK",
            url: "https://docs.sonarsource.com/sonarqube-server/instance-administration/ai-features/enable-ai-codefix/",
        },
        {
            label: "Community Build limits",
            url: "https://docs.sonarsource.com/sonarqube-community-build/feature-comparison-table/",
        },
        { label: "License", url: "https://www.sonarsource.com/license/" },
        { label: "Trust Center", url: "https://www.sonarsource.com/trust-center/" },
        {
            label: "Gitar acquisition",
            url: "https://www.sonarsource.com/company/press-releases/sonar-acquires-gitar/",
        },
    ],
    faqList: [
        {
            question: "Can I self-host SonarQube?",
            answer: "Yes. Community Build is free to download with no seat minimum. Commercial self-hosting is SonarQube Server Developer, Enterprise, or Data Center with an annual LOC based license. SonarQube Cloud is SaaS only.",
        },
        {
            question: "Is SonarQube an AI code reviewer?",
            answer: "No. SonarQube Server and Cloud use deterministic static analysis and quality gates, not a language model that writes freeform PR reviews. Sonar's AI PR reviewer is Gitar, a separate product acquired in May 2026. Proval is an AI PR reviewer you host yourself.",
        },
        {
            question: "Does SonarQube support GitLab self-managed?",
            answer: "Yes. Server supports GitLab self-managed and the docs recommend GitLab 17.5 or newer. Cloud connects to GitLab as well.",
        },
        {
            question: "Does SonarQube support Forgejo or Gitea?",
            answer: "Not in the official integration lists. SonarQube lists GitHub, GitLab, Bitbucket, and Azure DevOps. Proval supports Forgejo directly, and Gitea and Codeberg through the Forgejo compatible API.",
        },
        {
            question: "Can I use my own LLM with SonarQube?",
            answer: "Only on Server Enterprise or Data Center, where you can use Azure OpenAI, AWS Bedrock, or a self-hosted gateway such as Ollama. The pricing page lists BYOK for Cloud Enterprise. Developer and Cloud Team cannot.",
        },
        {
            question: "Is Proval cheaper than SonarQube?",
            answer: "Proval is free and has no LOC meter. SonarQube Cloud starts at $34 a month for 100k LOC and Server Developer at $720 a year. A frontier model Proval review can still cost as much as a SaaS review, so measure your own usage.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
