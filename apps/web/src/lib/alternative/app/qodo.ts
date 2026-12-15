import type { Competitor } from "../competitorList";

export default {
    name: "Qodo",
    title: "Qodo Alternative | Proval",
    description: "Qodo alternative for self-hosted AI PR review, Forgejo, and Your Own Model without seat lock-in.",
    heroLead: "Looking for a Qodo alternative?",
    intro: "Qodo (and the related PR-Agent open source line) covers review, tests, and IDE workflows as a broader platform. A Qodo alternative like Proval fits teams that want one lightweight self-hosted review agent with clear webhook driven policy instead of a full suite and metered credits.",
    verdict:
        "Pick Proval for a single open source review service you deploy yourself. Prefer Qodo when you need the wider platform (tests, IDE) and are fine with SaaS or Enterprise on-prem packaging.",
    ogSubtitle: "Self-hosted AI code review with your own model on your infrastructure.",
    summary: {
        pricing: "~$30 per user + credits",
        selfHost: false,
        ownModel: false,
        gitlab: true,
        forgejo: false,
        openSource: false,
    },
    compareGroupList: [
        {
            title: "At a glance",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "Teams ~$30/user + credits (usage metered)",
                    proval: "Free + Your Own Model",
                },
                {
                    label: "Deployment",
                    competitor: "SaaS (on-prem is Enterprise; PR-Agent is separate OSS)",
                    proval: "Self-hosted",
                },
                {
                    label: "Works with",
                    competitor: "GitHub, GitLab, Bitbucket, Azure DevOps (Forgejo via PR-Agent only)",
                    proval: "GitHub, GitLab, Forgejo",
                },
                {
                    label: "Your own model or API",
                    competitor: "Managed SaaS (BYOK is Enterprise; PR-Agent needs your keys)",
                    proval: "Your Own API, Your Own Model",
                },
                {
                    label: "License",
                    competitor: "Qodo SaaS closed (PR-Agent is separate OSS)",
                    proval: "Open Source",
                },
                {
                    label: "Focus",
                    competitor: "Review, tests, IDE (platform suite)",
                    proval: "Lightweight agent loop, self-hosted, privacy-first",
                },
            ],
        },
        {
            title: "Capabilities",
            rowList: [
                { label: "Pull Request Review", competitor: true, proval: true },
                { label: "Pull Request Reply", competitor: true, proval: true },
                { label: "Issue Reply", competitor: false, proval: true },
                { label: "Inline Review", competitor: true, proval: true },
                { label: "PR Summary", competitor: true, proval: true },
                { label: "GitHub support", competitor: true, proval: true },
                { label: "GitLab support", competitor: true, proval: true },
                { label: "Open Source", competitor: false, proval: true },
                { label: "Self-hosted without Enterprise", competitor: false, proval: true },
                { label: "Local Model support", competitor: false, proval: true },
                { label: "Forgejo support", competitor: false, proval: true },
                { label: "Bitbucket / Azure DevOps", competitor: true, proval: false },
            ],
        },
    ],
} satisfies Omit<Competitor, "slug">;
