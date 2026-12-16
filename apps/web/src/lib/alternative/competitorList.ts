export type CompareRow = {
    label: string;
    competitor: string | boolean;
    proval: string | boolean;
};

export type CompareGroup = {
    title: string;
    rowList: CompareRow[];
};

export type Competitor = {
    slug: string;
    name: string;
    /** Pages in the same category link to each other under "Other <name> alternatives". */
    category: "ai-review" | "code-quality" | "review-platform";
    title: string;
    description: string;
    heroLead: string;
    intro: string;
    verdict: string;
    /** Subtitle of the generated /og-<slug>.png card, titled "Proval vs <name>". */
    ogSubtitle: string;
    /** Same criteria for every competitor so the hub can compare them in one table. */
    summary: {
        pricing: string;
        pullRequest: boolean;
        issue: boolean;
        dataOwnership: boolean;
        ownModel: boolean;
        openSource: boolean;
        gitProviderList: ("github" | "gitlab" | "forgejo" | "bitbucket" | "azure-devops" | "gerrit")[];
    };
    compareGroupList: CompareGroup[];
    dataFlowList?: string[];
    shortfallList?: { title: string; body: string }[];
    /** Overrides the default intro under "Where <name> is ahead." for tools in another category. */
    shortfallLead?: string;
    /** Overrides the closing CTA sentence for tools Proval does not run alongside. */
    ctaLead?: string;
    pricePlanList?: { name: string; perReview: number }[];
    pricingNote?: string;
    migration?: { file: string; code: string; mapList: { from: string; to: string }[] };
    pickProvalList?: string[];
    pickCompetitorList?: string[];
    verifiedAt?: string;
    sourceList?: { label: string; url: string }[];
    faqList?: { question: string; answer: string }[];
};

// One file per competitor in ./app, and the file name is the slug.
const moduleList = import.meta.glob<Omit<Competitor, "slug">>("./app/*.ts", { eager: true, import: "default" });

// Popularity rank from GitLab issue #112, most known first.
const RANK_LIST = [
    "coderabbit",
    "github-copilot",
    "sonarqube",
    "open-code-review",
    "gitlab-duo",
    "greptile",
    "snyk-code",
    "semgrep",
    "qodo",
    "graphite",
    "pr-agent",
    "codacy",
    "jetbrains-qodana",
    "cursor-bugbot",
    "claude-code-review",
    "gerrit",
    "openai-codex",
    "sourcery",
    "qlty",
    "bito",
];

export const COMPETITOR_LIST: Competitor[] = Object.entries(moduleList)
    .map(([path, competitor]) => {
        const slug = path.slice("./app/".length, -".ts".length);
        if (!RANK_LIST.includes(slug)) throw new Error(`Add "${slug}" to RANK_LIST in competitorList.ts`);
        return { slug, ...competitor };
    })
    .sort((a, b) => RANK_LIST.indexOf(a.slug) - RANK_LIST.indexOf(b.slug));
