import type { Competitor } from "../competitorList";

export default {
    name: "Graphite",
    title: "Graphite Alternative | Proval",
    description: "Graphite Agent alternative for self-hosted AI review outside GitHub-only stacked PR workflows.",
    heroLead: "Looking for a Graphite alternative?",
    intro: "Graphite combines stacked PRs, a merge queue, and Graphite Agent on GitHub. If you mainly need AI review on GitLab or Forgejo, or you refuse GitHub-only lock-in, Proval is a Graphite Agent alternative focused on self-hosted review rather than stacked PR UX.",
    verdict:
        "Choose Proval for multi-provider self-hosted review with Your Own Model. Stay with Graphite when stacked PRs and the Graphite inbox on GitHub are the product you want.",
    ogSubtitle: "Self-hosted AI code review with your own model on your infrastructure.",
    summary: {
        pricing: "$20 to $40 per user",
        selfHost: false,
        ownModel: false,
        gitlab: false,
        forgejo: false,
        openSource: false,
    },
    compareGroupList: [
        {
            title: "At a glance",
            rowList: [
                {
                    label: "Pricing",
                    competitor: "Starter ~$20, Team ~$40/user (AI unlimited on Team)",
                    proval: "Free + Your Own Model",
                },
                {
                    label: "Deployment",
                    competitor: "SaaS only (no self-host)",
                    proval: "Self-hosted",
                },
                {
                    label: "Works with",
                    competitor: "GitHub only (no GitLab or Forgejo)",
                    proval: "GitHub, GitLab, Forgejo",
                },
                {
                    label: "Your own model or API",
                    competitor: "Graphite Agent (managed)",
                    proval: "Your Own API, Your Own Model",
                },
                { label: "License", competitor: "Commercial (not open source)", proval: "Open Source" },
                {
                    label: "Focus",
                    competitor: "Stacked PRs + merge queue (workflow lock-in)",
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
                { label: "GitLab support", competitor: false, proval: true },
                { label: "Forgejo support", competitor: false, proval: true },
                { label: "Self-hosted without Enterprise", competitor: false, proval: true },
                { label: "Local Model support", competitor: false, proval: true },
                { label: "Open Source", competitor: false, proval: true },
                { label: "Graphite PR inbox UI", competitor: true, proval: false },
            ],
        },
    ],
} satisfies Omit<Competitor, "slug">;
