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
        selfHost: boolean;
        ownModel: boolean;
        gitlab: boolean;
        forgejo: boolean;
        openSource: boolean;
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

export const COMPETITOR_LIST: Competitor[] = Object.entries(moduleList)
    .map(([path, competitor]) => ({ slug: path.slice("./app/".length, -".ts".length), ...competitor }))
    .sort((a, b) => a.name.localeCompare(b.name));
