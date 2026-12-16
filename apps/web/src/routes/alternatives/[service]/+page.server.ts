import { error } from "@sveltejs/kit";
import { COMPETITOR_LIST } from "../../../lib/alternative/competitorList";
import type { EntryGenerator, PageServerLoad } from "./$types";

export const entries: EntryGenerator = () => COMPETITOR_LIST.map((item) => ({ service: item.slug }));

export const load: PageServerLoad = ({ params }) => {
    const competitor = COMPETITOR_LIST.find((item) => item.slug === params.service);
    if (!competitor) {
        error(404, "Alternative not found");
    }
    const otherList = COMPETITOR_LIST.filter((item) => item.slug !== competitor.slug);
    const sameCategoryList = otherList.filter((item) => item.category === competitor.category);
    // Only the fields the links need reach the client. Gerrit has no peer, so it falls back to the most known tools.
    const relatedList = (sameCategoryList.length ? sameCategoryList : otherList)
        .slice(0, 4)
        .map(({ slug, name, summary }) => ({ slug, name, pricing: summary.pricing }));
    const relatedTitle = sameCategoryList.length
        ? `Other ${competitor.name} alternatives we compared.`
        : "Other tools we compared.";
    return { competitor, relatedList, relatedTitle };
};
