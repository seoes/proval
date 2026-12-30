import { apiScopeValueList } from "@proval/types";
import type { ApiScope, AuthMeResponse, UserRole } from "@proval/types";

function isUnauthenticatedMode(auth: AuthMeResponse): boolean {
    return !auth.isAuthEnabled && !auth.user;
}

function hasRole(auth: AuthMeResponse, allowedRoleList: readonly UserRole[]): boolean {
    if (isUnauthenticatedMode(auth)) {
        return true;
    }
    if (!auth.user) {
        return false;
    }
    return allowedRoleList.includes(auth.user.role);
}

export function canManageRepository(auth: AuthMeResponse): boolean {
    return hasRole(auth, ["admin", "maintainer"]);
}

export function canManageKnowledge(auth: AuthMeResponse): boolean {
    return hasRole(auth, ["admin", "maintainer"]);
}

export function canManageGitProvider(auth: AuthMeResponse): boolean {
    return hasRole(auth, ["admin"]);
}

export function canCreateModelProvider(auth: AuthMeResponse): boolean {
    return hasRole(auth, ["admin", "maintainer"]);
}

export function canManageInstanceSettings(auth: AuthMeResponse): boolean {
    return hasRole(auth, ["admin"]);
}

const MAINTAINER_API_SCOPE_LIST: readonly ApiScope[] = [
    "repository:read",
    "repository:write",
    "activity:read",
    "activity:write",
    "model:read",
    "model:write",
    "access:read",
    "settings:read",
    "knowledge:read",
    "knowledge:write",
];

const USER_API_SCOPE_LIST: readonly ApiScope[] = [
    "repository:read",
    "activity:read",
    "activity:write",
    "model:read",
    "access:read",
    "settings:read",
    "knowledge:read",
];

export function getAllowedApiScopeList(role: UserRole): ApiScope[] {
    if (role === "admin") {
        return [...apiScopeValueList];
    }
    if (role === "maintainer") {
        return [...MAINTAINER_API_SCOPE_LIST];
    }
    return [...USER_API_SCOPE_LIST];
}
