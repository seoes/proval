import { redirect } from "@sveltejs/kit";
import type { PageLoad } from "./$types";
import fetchApi from "$lib/utils";
import type { InstanceSettingResponse, UserResponse } from "@proval/types";

export const load: PageLoad = async ({ parent }) => {
    const { auth } = await parent();
    // Without authentication anyone can edit the custom instruction here.
    if (auth.isAuthEnabled && auth.user?.role !== "admin") {
        throw redirect(302, "/settings");
    }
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

    // Admins see how many users a change to SSO affects.
    let userList: UserResponse[] = [];
    if (auth.user?.role === "admin") {
        const userResponse = await fetchApi("/user");
        if (userResponse.ok) {
            userList = await userResponse.json();
        }
    }

    return { auth, setting, userList };
};
