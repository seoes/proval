import type { Competitor } from "../competitorList";

export default {
    name: "Gerrit",
    category: "review-platform",
    title: "AI Code Review Alternative to Gerrit | Proval",
    description:
        "Moving from Gerrit to GitLab or Forgejo? Proval adds self-hosted AI review with your own model on the new host. It does not replace Gerrit or integrate with it.",
    heroLead: "Self-hosted AI review for teams moving off Gerrit",
    intro: "Gerrit is a Git host and review workflow server that gates merges, not an AI reviewer, and Proval neither replaces it nor integrates with it. If your team is moving from Gerrit to GitLab, Forgejo, or GitHub, Proval runs on your own infrastructure next to the new host and reviews every pull request with the model you choose.",
    verdict:
        "Choose Proval when your code already lives on GitHub, GitLab, or Forgejo and you want a self-hosted LLM reviewer with your own model endpoint. Choose Gerrit when you want to host Git yourself and gate every merge through patchset review, fine-grained permissions, and submit requirements.",
    ogSubtitle: "Self-hosted AI review for GitHub, GitLab, and Forgejo pull requests.",
    summary: {
        pricing: "Free (Apache 2.0)",
        pullRequest: true,
        issue: false,
        dataOwnership: true,
        ownModel: false,
        openSource: true,
        gitProviderList: ["gerrit"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "Free, Apache 2.0, no licence fee",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "Self-hosted WAR file or Docker image",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Paid support",
                    competitor: "Optional GerritForge Enterprise support, for a fee",
                    proval: "No paid or hosted tier",
                },
                { label: "Source code", competitor: "Open source, Apache 2.0", proval: "Open source" },
            ],
        },
        {
            title: "What the product is",
            rowList: [
                {
                    label: "Primary job",
                    competitor: "Git host and code review workflow server",
                    proval: "AI pull request reviewer",
                },
                { label: "Own Git repository hosting", competitor: true, proval: false },
                { label: "Patchset workflow", competitor: true, proval: false },
                { label: "Merge gating and submit requirements", competitor: true, proval: false },
                { label: "Fine-grained access control", competitor: true, proval: false },
                { label: "CI gating and Checks API", competitor: true, proval: false },
                { label: "Clustering and zero downtime upgrades", competitor: true, proval: false },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                {
                    label: "GitHub",
                    competitor: "Replication and PR to change plugin",
                    proval: true,
                },
                { label: "GitLab", competitor: false, proval: true },
                { label: "Forgejo, Gitea, Codeberg", competitor: false, proval: true },
            ],
        },
        {
            title: "AI review",
            rowList: [
                { label: "AI review in core", competitor: false, proval: true },
                {
                    label: "How you get AI review",
                    competitor: "Optional AiCodeReviewProvider plugin",
                    proval: "Built in",
                },
                {
                    label: "Model",
                    competitor: "Chosen in user preferences by the plugin",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Local model",
                    competitor: "Through a separate BSL 1.1 plugin",
                    proval: "Directly, with an endpoint you configure",
                },
                {
                    label: "AI comments marked as AI",
                    competitor: "isAi flag since 3.15",
                    proval: false,
                },
                {
                    label: "Configuration",
                    competitor: "gerrit.config and refs/meta/config",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
    ],
    shortfallLead:
        "Gerrit does a different job. It hosts Git and gates merges, and Proval has no Gerrit integration, so here is where Gerrit is stronger and where the two still overlap.",
    ctaLead: "One container, your model, your Git provider. Start with a pull request on GitHub, GitLab, or Forgejo.",
    shortfallList: [
        {
            title: "Git hosting and merge gate",
            body: "Gerrit hosts your Git repositories and controls what merges through submit requirements and permissions. Proval connects to a forge that already exists and has no merge gate.",
        },
        {
            title: "Patchset workflow",
            body: "Gerrit iterates on patchsets with votes, labels, and inline comments before a change lands. Proval reviews a pull request on a push or a trigger word with no submit step.",
        },
        {
            title: "Access control for AI",
            body: "Gerrit 3.15 marks AI comments with an isAi flag and uses a default deny aiReview permission. Proval has a minimum access level to trigger reviews, with no approval gate.",
        },
        {
            title: "Scale and CI gating",
            body: "Gerrit supports active-active clustering, zero downtime upgrades, and CI gating through the Checks API. Proval is one container with SQLite and no such controls.",
        },
        {
            title: "Plugin ecosystem",
            body: "Gerrit has 100+ community plugins and a REST API for custom workflows. Proval has a fixed set of repository settings and no plugin system.",
        },
    ],
    pickProvalList: [
        "You are moving from Gerrit to GitLab, Forgejo, or GitHub",
        "You want an AI reviewer you host without running a Gerrit server",
        "You want to choose the model per repository, including a local endpoint",
        "You want token usage per model and repository in a dashboard",
    ],
    pickCompetitorList: [
        "You want to host Git yourself and gate every merge",
        "You run a patchset workflow with submit requirements",
        "You need fine-grained access control and CI gating",
        "You need active-active clustering at large scale",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Homepage", url: "https://www.gerritcodereview.com/" },
        { label: "AI review 3.14", url: "https://www.gerritcodereview.com/3.14.html" },
        { label: "AI comments 3.15", url: "https://www.gerritcodereview.com/3.15.html" },
        { label: "Plugins", url: "https://www.gerritcodereview.com/plugins.html" },
        { label: "Support", url: "https://www.gerritcodereview.com/support.html" },
        {
            label: "Source and licence",
            url: "https://gerrit.googlesource.com/gerrit/+/HEAD/README.md",
        },
        {
            label: "AI provider plugin",
            url: "https://github.com/GerritForge/ai-review-agent-provider",
        },
    ],
    faqList: [
        {
            question: "Is Gerrit an AI code review bot?",
            answer: "No. Gerrit is a self-hosted code review workflow server and Git host. AI review is optional and needs an AiCodeReviewProvider plugin. Proval is an AI reviewer, but it does not integrate with Gerrit.",
        },
        {
            question: "Can Proval replace Gerrit?",
            answer: "No. Proval reviews pull requests on GitHub, GitLab, and Forgejo and has no Gerrit integration. It has no patchset workflow, Git hosting, or merge gate, so it is not a drop-in replacement.",
        },
        {
            question: "Is Gerrit free and open source?",
            answer: "Yes. Gerrit is Apache 2.0 with no licence fee and no seat minimum. GerritForge sells optional Enterprise support for a fee, and the separate AI provider plugin uses BSL 1.1.",
        },
        {
            question: "Can I self-host Gerrit?",
            answer: "Yes. Run the WAR file or the official Docker image with no licence key or seat minimum. Proval is also self-hosted, as one Docker image with SQLite.",
        },
        {
            question: "Does Gerrit send my code to an AI model?",
            answer: "Not in core, because Gerrit has no built-in LLM. When an AI plugin is active, the patch goes to the chosen provider and is capped at 200,000 characters. Private changes are excluded.",
        },
        {
            question: "Does Gerrit work with GitLab, Forgejo, or Gitea?",
            answer: "No, not as a review target. Gerrit hosts its own Git repositories and lists a GitHub replication plugin, but no GitLab, Gitea, or Forgejo plugin appears on its plugin list. Proval supports GitHub, GitLab, and Forgejo.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
