import { COMPETITOR_LIST } from "../../lib/alternative/competitorList";
import type { PageServerLoad } from "./$types";

// Only the fields the list needs reach the client, so the bundle stays small as entries grow.
export const load: PageServerLoad = () => ({
    competitorList: COMPETITOR_LIST.map(({ slug, name, summary }) => ({ slug, name, summary })),
});
