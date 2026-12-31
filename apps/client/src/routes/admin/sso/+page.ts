import { redirect } from "@sveltejs/kit";
import type { InstanceSettingResponse } from "@proval/types";
import fetchApi from "$lib/utils";
import type { PageLoad } from "./$types";

export const load: PageLoad = async ({ parent }) => {
    const { auth } = await parent();
    if (auth.user?.role !== "admin") {
        throw redirect(302, "/settings");
    }
    const response = await fetchApi("/settings");
    if (!response.ok) {
        throw new Error("Failed to load settings");
    }
    const setting: InstanceSettingResponse = await response.json();
    return { setting };
};
