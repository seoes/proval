import { oidcLoginErrorMessage, type AuthMeResponse } from "@proval/types";
import fetchApi from "$lib/utils";

export const AUTH_PAGE_PATH_LIST = ["/setup", "/login", "/register"] as const;

export function isAuthPagePath(pathname: string): boolean {
    return (AUTH_PAGE_PATH_LIST as readonly string[]).includes(pathname);
}

export async function fetchAuthMe(): Promise<AuthMeResponse> {
    const response = await fetchApi("/auth/me");
    if (!response.ok) {
        throw new Error(`Failed to load auth state (${response.status})`);
    }
    return response.json();
}

/** The SSO callback sends failures back as ?error=code. */
export function findOidcErrorMessage(url: URL): string {
    const error = url.searchParams.get("error") ?? "";
    return Object.hasOwn(oidcLoginErrorMessage, error)
        ? oidcLoginErrorMessage[error as keyof typeof oidcLoginErrorMessage]
        : "";
}
