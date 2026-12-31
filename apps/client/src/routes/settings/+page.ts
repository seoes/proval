import type { PageLoad } from "./$types";
import fetchApi from "$lib/utils";
import type { ApiTokenResponse, InstanceSettingResponse } from "@proval/types";

export const load: PageLoad = async ({ parent }) => {
    const { auth } = await parent();
    // Token management needs a session, so an anonymous or token authenticated
    // visitor simply gets an empty list rather than an error.
    let tokenList: ApiTokenResponse[] = [];
    if (auth.user) {
        const tokenResponse = await fetchApi("/api-token");
        if (tokenResponse.ok) {
            tokenList = await tokenResponse.json();
        }
    }

    let oidcIssuer: string | null = null;
    if (auth.user && auth.isSsoConfigured) {
        const settingResponse = await fetchApi("/settings");
        if (settingResponse.ok) {
            oidcIssuer = ((await settingResponse.json()) as InstanceSettingResponse).oidcIssuer;
        }
    }

    return { auth, tokenList, oidcIssuer };
};
