import type { Competitor } from "../competitorList";

export default {
    name: "Greptile",
    title: "Greptile Alternative | Proval",
    description: "Greptile alternative for predictable cost, self-hosted privacy, Forgejo, and local LLM code review.",
    heroLead: "Looking for a Greptile alternative?",
    intro: "Greptile leans on a heavy repo graph index and seat plus overage pricing. Teams that want predictable cost, Forgejo, or a local LLM path often search for a Greptile alternative that stays lightweight and fully self-hosted without a custom license deal.",
    verdict:
        "Use Proval when privacy, open source, and Your Own Model matter more than a managed graph index. Keep Greptile when you want their SaaS indexing depth and are comfortable with seat plus review overage pricing.",
    ogSubtitle: "Self-hosted AI code review with your own model on your infrastructure.",
    summary: {
        pricing: "$30 per seat + $1 per extra review",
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
                    competitor: "$30/seat + $1/extra review (per author overage)",
                    proval: "Free + Your Own Model",
                },
                {
                    label: "Deployment",
                    competitor: "SaaS (self-host needs a license deal)",
                    proval: "Self-hosted",
                },
                {
                    label: "Works with",
                    competitor: "GitHub, GitLab (no Forgejo)",
                    proval: "GitHub, GitLab, Forgejo",
                },
                {
                    label: "Your own model or API",
                    competitor: "Managed cloud (customer LLM on licensed self-host)",
                    proval: "Your Own API, Your Own Model",
                },
                { label: "License", competitor: "Commercial (not open source)", proval: "Open Source" },
                {
                    label: "Focus",
                    competitor: "Repo graph index, TREX (heavier stack)",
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
                { label: "Self-hosted", competitor: true, proval: true },
                { label: "Local Model support", competitor: true, proval: true },
                { label: "Forgejo support", competitor: false, proval: true },
                { label: "Open Source", competitor: false, proval: true },
                { label: "Self-hosted without a license deal", competitor: false, proval: true },
            ],
        },
    ],
} satisfies Omit<Competitor, "slug">;
