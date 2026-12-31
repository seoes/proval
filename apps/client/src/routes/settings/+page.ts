import type { PageLoad } from "./$types";
import fetchApi from "$lib/utils";
import type { ApiTokenResponse, InstanceSettingResponse, UserResponse } from "@proval/types";

export const load: PageLoad = async ({ parent }) => {
    const { auth } = await parent();
    const response = await fetchApi("/settings");
    const setting: InstanceSettingResponse = response.ok
        ? await response.json()
        : {
              isAuthEnabled: auth.isAuthEnabled,
              isRegistrationEnabled: auth.isRegistrationEnabled,
              isRerunInterruptedActivity: false,
              isWaitForRunningActivityOnShutdown: false,
              userPrompt: null,
              oidcIssuer: null,
              oidcClientId: null,
              hasOidcClientSecret: false,
              oidcScopes: "",
              isSsoRequired: auth.isSsoRequired,
              isSsoRegistrationEnabled: false,
          };

    // Token management needs a session, so an anonymous or token authenticated
    // visitor simply gets an empty list rather than an error.
    let tokenList: ApiTokenResponse[] = [];
    if (auth.user) {
        const tokenResponse = await fetchApi("/api-token");
        if (tokenResponse.ok) {
            tokenList = await tokenResponse.json();
        }
    }

    // Admins see how many users a change to SSO affects.
    let userList: UserResponse[] = [];
    if (auth.user?.role === "admin") {
        const userResponse = await fetchApi("/user");
        if (userResponse.ok) {
            userList = await userResponse.json();
        }
    }

    return { auth, setting, tokenList, userList };
};
