import type { Competitor } from "../competitorList";

export default {
    name: "GitHub Copilot code review",
    category: "ai-review",
    title: "Self-Hosted GitHub Copilot Code Review Alternative | Proval",
    description:
        "Copilot code review runs in GitHub cloud with a fixed model and metered credits. Proval is a free reviewer you host with your own model, GitLab and Forgejo too.",
    heroLead: "The Copilot code review alternative you host yourself",
    intro: "Proval reviews pull requests with a summary and inline comments, the way Copilot code review does. It runs as one container you host and uses a model you choose, while Copilot review is a GitHub feature with a fixed model and a seat plus metered credits.",
    verdict:
        "Proval is for teams that need to self-host, choose their own model, or review on GitLab and Forgejo. Copilot code review is for teams whose code lives on GitHub.com and who want the reviewer inside the native pull request UI, with applyable suggestions and approving reviews.",
    ogSubtitle: "Self-hosted Copilot code review alternative with your own model.",
    summary: {
        pricing: "$10/user/mo + metered AI credits",
        pullRequest: true,
        issue: false,
        dataOwnership: false,
        ownModel: false,
        openSource: false,
        gitProviderList: ["github", "azure-devops"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "Pro $10 per user per month, plus metered credits",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Who counts as a seat",
                    competitor: "One assigned user license per seat",
                    proval: "No seats. You pay your model provider",
                },
                {
                    label: "Cost per review",
                    competitor: "$0.25 Lite to $10 Max average in credits, plus Actions minutes",
                    proval: "Token cost on your own endpoint",
                },
                {
                    label: "Hosting",
                    competitor: "SaaS. Not available on GitHub Enterprise Server",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "Fixed, undisclosed mix. No model switching",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "GitHub cloud, then undisclosed model vendors",
                    proval: "Only the model endpoint you configure",
                },
                { label: "Source code", competitor: "Closed source", proval: "Open source" },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitHub Enterprise Server", competitor: false, proval: false },
                { label: "GitLab", competitor: false, proval: true },
                { label: "Forgejo, Gitea, Codeberg", competitor: false, proval: true },
                {
                    label: "Azure DevOps",
                    competitor: "Public preview in the Copilot app",
                    proval: false,
                },
                { label: "Bitbucket", competitor: false, proval: false },
            ],
        },
        {
            title: "Pull request review",
            rowList: [
                { label: "Review summary", competitor: true, proval: true },
                { label: "Inline comments with code suggestions", competitor: true, proval: true },
                { label: "Replies in review threads", competitor: false, proval: true },
                { label: "Review on a trigger comment", competitor: false, proval: true },
                {
                    label: "Skip drafts, filter target branches",
                    competitor: "Draft review toggle, rulesets set triggers",
                    proval: true,
                },
                { label: "Approving review for required checks", competitor: true, proval: "Optional, off by default" },
                { label: "Comment on new issues", competitor: false, proval: true },
                {
                    label: "Review effort levels",
                    competitor: "Lite, Balanced, Max, Adaptive",
                    proval: "Reasoning effort per repository",
                },
                {
                    label: "Configuration",
                    competitor: ".github/copilot-instructions.md and settings",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                { label: "IDE and CLI reviews", competitor: true, proval: false },
                { label: "Autofix via cloud agent", competitor: true, proval: false },
                {
                    label: "Built in linters and security scanners",
                    competitor: "Dependency and license scans in preview",
                    proval: false,
                },
                { label: "Agentic repo context and MCP", competitor: true, proval: false },
                { label: "Governance, audits, certifications", competitor: true, proval: false },
            ],
        },
    ],
    dataFlowList: [
        "Your GitHub repository",
        "GitHub cloud review service",
        "Model vendors including OpenAI and Anthropic",
    ],
    shortfallLead:
        "Copilot code review is the deepest integrated option when your code lives on GitHub.com. It is also tied to GitHub plans and a fixed model, so here is where it leads and where Proval still leaves you a choice.",
    shortfallList: [
        {
            title: "Native GitHub experience",
            body: "Copilot appears as a reviewer in the pull request UI, posts severity labelled comments with applyable suggestions, and can leave an approving review. Proval posts comments and has optional PR approval.",
        },
        {
            title: "Agentic context",
            body: "Copilot reads the whole repository, can search related public repositories, uses MCP servers and skills, and hands fixes to a cloud agent. Proval has no code graph, index, learnings, or autofix commits.",
        },
        {
            title: "IDE and CLI",
            body: "Copilot reviews in VS Code, Visual Studio, Xcode, JetBrains, the CLI, and the REST API. Proval reviews only on the Git provider.",
        },
        {
            title: "Enterprise governance",
            body: "Copilot documents policies, audit logs, budgets, data residency, a DPA, and named certifications. Proval is a single container with encrypted secrets and a token dashboard.",
        },
        {
            title: "Security scans",
            body: "Copilot offers dependency and license scans in preview, and GitHub Code Quality adds CodeQL rules and coverage gates. Proval has no built in scanners or linters.",
        },
        {
            title: "Azure DevOps",
            body: "The Copilot app supports Azure DevOps pull requests in public preview. Proval does not support Azure DevOps.",
        },
    ],
    pickProvalList: [
        "Your code must stay on your network or reach only a model you configure",
        "You review on GitLab, Forgejo, Gitea, or Codeberg",
        "You want to self-host without an Enterprise contract or seat minimum",
        "You want to choose the model per repository, including a local one",
    ],
    pickCompetitorList: [
        "Your code lives on GitHub.com and you want the reviewer in the pull request UI",
        "You want applyable suggestions and approving reviews for required checks",
        "You already pay for Copilot seats for IDE use and want review in the same rollout",
        "You need enterprise policies, data residency, and a signed DPA",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        {
            label: "Issues",
            url: "https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/about-automations",
        },
        { label: "Pricing", url: "https://docs.github.com/en/copilot/get-started/plans" },
        {
            label: "Code review",
            url: "https://docs.github.com/en/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/code-review",
        },
        {
            label: "Review cost",
            url: "https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing",
        },
        {
            label: "Self-hosted runners",
            url: "https://docs.github.com/en/copilot/how-tos/copilot-on-github/set-up-copilot/configure-runners",
        },
        {
            label: "BYOK",
            url: "https://docs.github.com/en/copilot/concepts/models/bring-your-own-key",
        },
        {
            label: "Training policy",
            url: "https://docs.github.com/en/copilot/how-tos/manage-your-account/manage-policies",
        },
        {
            label: "Configuration",
            url: "https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/add-custom-instructions/add-repository-instructions",
        },
    ],
    faqList: [
        {
            question: "Can I self-host GitHub Copilot code review?",
            answer: "No. Copilot is not available for GitHub Enterprise Server. You can run the agentic Actions steps on ARC managed self-hosted runners, but the review service and model inference stay in GitHub's cloud. Proval runs as a container you host yourself.",
        },
        {
            question: "Is there an open source alternative to GitHub Copilot code review?",
            answer: "Yes. Proval is free and AGPL-3.0, and you run it with Docker Compose. It reviews GitHub, GitLab, and Forgejo pull requests with a model endpoint you choose. Copilot review is a closed source hosted feature.",
        },
        {
            question: "Does GitHub Copilot code review support GitLab or Forgejo?",
            answer: "No. The availability list names GitHub.com, GitHub CLI, GitHub Mobile, VS Code, Visual Studio, Xcode, JetBrains IDEs, and Azure DevOps. GitLab, Gitea, and Forgejo are not listed. Proval supports GitHub, GitLab, and Forgejo.",
        },
        {
            question: "Can I use my own LLM with GitHub Copilot code review?",
            answer: "No. GitHub says code review uses a carefully tuned mix of models and that model switching is not supported. BYOK works in Copilot Chat, CLI, the app, and the SDK, but not in code review. Proval lets you choose a model per repository.",
        },
        {
            question: "Is Proval cheaper than GitHub Copilot code review?",
            answer: "It depends. Copilot starts at $10 per user per month plus AI credits and Actions minutes for each review, while Proval is free software you host. With a frontier model a Proval review can cost as much, so measure your own token usage.",
        },
        {
            question: "Does GitHub Copilot use my code to train its models?",
            answer: "On Copilot Business and Copilot Enterprise, GitHub says customer data is not used to train models and is covered by a Data Protection Agreement. On individual plans, GitHub may use interactions for training from April 24, 2026, with an opt out in personal settings.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
