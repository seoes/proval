import type { Competitor } from "../competitorList";

export default {
    name: "OpenAI Codex",
    title: "Open Source, Self-Hosted OpenAI Codex Alternative | Proval",
    description:
        "Proval is a free, open source Codex code review alternative you host yourself. Bring your own model and review pull requests on GitHub, GitLab, and Forgejo.",
    heroLead: "The OpenAI Codex code review alternative you host yourself",
    intro: "Proval reviews pull requests on GitHub and GitLab with a summary and inline comments, the core of what Codex cloud review does. It runs as one Docker container on your server with the model you choose, while Codex cloud review runs inside a ChatGPT plan on OpenAI managed infrastructure.",
    verdict:
        "Proval is for teams that need to self-host, bring their own model, or review on Forgejo and Gitea. Codex is for teams that already pay for ChatGPT and want a hosted GitHub reviewer, a desktop review plugin, and a cloud agent that can push fixes.",
    ogSubtitle: "Self-hosted alternative to Codex cloud review with your own model.",
    summary: {
        pricing: "Included in $20/mo ChatGPT Plus",
        pullRequest: true,
        issue: false,
        dataOwnership: false,
        ownModel: false,
        openSource: false,
        gitProviderList: ["github", "gitlab"],
    },
    compareGroupList: [
        {
            title: "Cost and hosting",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "Included in $20/mo ChatGPT Plus, no per review price",
                    proval: "Free. You pay your model provider",
                },
                {
                    label: "Who counts as a seat",
                    competitor: "Needs a ChatGPT plan. Business has a two seat minimum",
                    proval: "No seats. You pay your model provider",
                },
                {
                    label: "Hosting",
                    competitor: "Codex cloud on OpenAI managed infrastructure",
                    proval: "Self-hosted with Docker Compose",
                },
                {
                    label: "Model",
                    competitor: "OpenAI models, no BYOK path. Local CLI accepts API keys",
                    proval: "Any OpenAI compatible or Anthropic endpoint, including local",
                },
                {
                    label: "Where your code goes",
                    competitor: "Codex cloud on OpenAI managed infrastructure",
                    proval: "Only the model endpoint you configure",
                },
                {
                    label: "Source code",
                    competitor: "Cloud review and IDE extension are closed source",
                    proval: "Open source",
                },
            ],
        },
        {
            title: "Git providers",
            rowList: [
                { label: "GitHub", competitor: true, proval: true },
                { label: "GitLab", competitor: "Preview or beta", proval: true },
                {
                    label: "GitLab Self-Managed and Dedicated",
                    competitor: "Beta connector, admin setup, GitLab 19.0+",
                    proval: "No distinct integration path",
                },
                { label: "Forgejo, Gitea, Codeberg", competitor: false, proval: true },
                { label: "Bitbucket, Azure DevOps", competitor: false, proval: false },
            ],
        },
        {
            title: "Pull request review",
            rowList: [
                { label: "Review summary", competitor: true, proval: true },
                { label: "Inline review comments", competitor: true, proval: true },
                {
                    label: "Review focus",
                    competitor: "P0 and P1 issues only on GitHub",
                    proval: "Severity on each inline comment",
                },
                {
                    label: "Review on a trigger comment",
                    competitor: "@codex review mention",
                    proval: "Review on trigger word",
                },
                {
                    label: "Automatic review triggers",
                    competitor: "On open, every push, Smart Trigger experimental",
                    proval: "Off, First push, Every push, trigger word",
                },
                {
                    label: "Push a fix from a finding",
                    competitor: "Cloud agent can push a commit",
                    proval: false,
                },
                {
                    label: "Configuration",
                    competitor: "AGENTS.md Code Review Rules section",
                    proval: "Repository settings in the dashboard",
                },
            ],
        },
        {
            title: "Beyond review",
            rowList: [
                { label: "Desktop app review plugin", competitor: true, proval: false },
                { label: "Local CLI and IDE diff review", competitor: true, proval: false },
                { label: "GitHub Action for CI reviews", competitor: true, proval: false },
                {
                    label: "Dedicated security review",
                    competitor: "Research preview",
                    proval: false,
                },
                {
                    label: "Public compliance certifications and DPA",
                    competitor: true,
                    proval: "Not published in our docs",
                },
            ],
        },
    ],
    shortfallLead:
        "Codex does more than review pull requests. These are the parts of its ChatGPT workflow that Proval does not replace, along with a few places where its hosted review is ahead.",
    shortfallList: [
        {
            title: "More than review",
            body: "Codex has a desktop Code Review plugin, a local /review command, a GitHub Action, and a cloud coding agent. Proval reviews pull requests on the Git provider only.",
        },
        {
            title: "Cloud agent applies fixes",
            body: "With permission, Codex can push a fix to a branch from a review finding. Proval suggests code in comments but never pushes commits.",
        },
        {
            title: "Dedicated security review",
            body: "Codex offers a separate Security Review for security risks and threat models in research preview. Proval has no built in security scanner.",
        },
        {
            title: "No server to run",
            body: "GitHub review is a toggle in Codex settings and needs no server. Proval is a container you deploy, update, and expose to webhooks.",
        },
        {
            title: "GitLab managed connectors",
            body: "Codex covers GitLab Self-Managed and Dedicated through a managed connector in beta, with admin setup. Proval has no distinct integration for those deployments.",
        },
        {
            title: "Compliance paperwork",
            body: "OpenAI publishes SOC 2 Type 2 and ISO certifications, a DPA, and data residency controls. Those are not published in Proval docs.",
        },
    ],
    pickProvalList: [
        "Your code must stay on your network or reach only a model you configure",
        "You want to self-host without a ChatGPT subscription or seat minimum",
        "You use Forgejo, Gitea, or Codeberg",
        "You want to choose the model per repository, including a local one",
    ],
    pickCompetitorList: [
        "You already pay for ChatGPT Plus or a Business workspace",
        "You want a hosted reviewer with no server to run",
        "You want the desktop plugin, local diff review, or an agent that pushes fixes",
        "You need GitLab Self-Managed or Dedicated through a managed connector",
    ],
    verifiedAt: "2026-12-15",
    sourceList: [
        { label: "Code review docs", url: "https://learn.chatgpt.com/docs/code-review.md" },
        { label: "GitHub review setup", url: "https://learn.chatgpt.com/docs/third-party/github.md" },
        { label: "GitLab review setup", url: "https://learn.chatgpt.com/docs/third-party/gitlab.md" },
        { label: "Pricing", url: "https://learn.chatgpt.com/docs/pricing.md" },
        { label: "Open source", url: "https://learn.chatgpt.com/docs/open-source.md" },
        {
            label: "Cloud security",
            url: "https://learn.chatgpt.com/docs/enterprise/chatgpt-work-cloud-security.md",
        },
        { label: "Security", url: "https://openai.com/security/" },
    ],
    faqList: [
        {
            question: "Is there an open source alternative to Codex code review?",
            answer: "Yes. Proval is a free, open source AI code review agent you run with Docker Compose. It reviews pull requests and posts inline comments on GitHub, GitLab, and Forgejo, using a model endpoint you configure. Codex cloud review and its IDE extension are not open source.",
        },
        {
            question: "Can I self-host Codex code review?",
            answer: "No. Cloud review runs on OpenAI managed infrastructure with no customer operated review server. The open source Codex CLI can review a local diff, but it is not the hosted pull request reviewer.",
        },
        {
            question: "Does Codex support GitLab?",
            answer: "Yes, in preview or beta. GitLab merge request review is available on all ChatGPT plans and runs in Codex cloud. Self-Managed and Dedicated need workspace admin setup and GitLab 19.0 or later for webhooks.",
        },
        {
            question: "Can I use my own LLM or API key with Codex code review?",
            answer: "Not for the hosted reviewer. Cloud code review is tied to a ChatGPT plan and has no bring your own model path. The local CLI and its /review command do accept API keys and customer gateways, but that is a separate local path.",
        },
        {
            question: "Is Proval cheaper than Codex code review?",
            answer: "Not in general. Proval is free software, but a review with a frontier model can cost as much as a SaaS review. Codex bundles cloud review into ChatGPT plans and publishes no per review price. The Proval dashboard shows token usage per model and repository.",
        },
        {
            question: "Does Codex review Forgejo or Gitea pull requests?",
            answer: "No, not as a documented integration. Codex lists GitHub and GitLab. Proval supports Forgejo directly, and Gitea and Codeberg through the Forgejo compatible API.",
        },
    ],
} satisfies Omit<Competitor, "slug">;
