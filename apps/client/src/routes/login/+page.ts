import type { PageLoad } from "./$types";
import { findOidcErrorMessage } from "$lib/auth";

export const load: PageLoad = async ({ url, parent }) => {
    const { auth } = await parent();
    const next = url.searchParams.get("next");
    // Same rule as sanitizeNextPath in the api. Browsers drop control characters, so /<tab>/host is another origin.
    // eslint-disable-next-line no-control-regex
    const nextPath = next && /^\/(?![/\\])[^\\\u0000-\u001f]*$/.test(next) ? next : "/";
    return { auth, nextPath, oidcErrorMessage: findOidcErrorMessage(url) };
};
