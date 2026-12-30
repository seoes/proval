import { createMiddleware } from "hono/factory";
import { apiScopeValueList, type ApiScope, type UserResponse, type UserRole } from "@proval/types";
import type { AuthVariables } from "./auth.middleware.js";
import { authService } from "./auth.service.js";

const maintainerScopeList: readonly ApiScope[] = [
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

const userScopeList: readonly ApiScope[] = [
    "repository:read",
    "activity:read",
    "activity:write",
    "model:read",
    "access:read",
    "settings:read",
    "knowledge:read",
];

const roleApiScopeMap: Record<UserRole, readonly ApiScope[]> = {
    admin: apiScopeValueList,
    maintainer: maintainerScopeList,
    user: userScopeList,
};

/**
 * Restricts a Hono route to callers whose role is in allowedRoleList.
 * Allows unauthenticated requests through only when auth is disabled.
 */
export function requireRole(allowedRoleList: UserRole[]) {
    return createMiddleware<{ Variables: AuthVariables }>(async (c, next) => {
        const user = c.get("user");
        if (!user) {
            const setting = await authService.getOrCreateInstanceSetting();
            if (!setting.authEnabled) {
                await next();
                return;
            }
            return c.json({ error: "Unauthorized" }, 401);
        }
        if (!allowedRoleList.includes(user.role)) {
            return c.json({ error: "Forbidden" }, 403);
        }
        await next();
    });
}

/**
 * Checks whether a caller can modify an owned resource such as a model provider.
 * Legacy rows with null creator are editable only by admins when auth is enabled.
 */
export function canEditOwnedResource(
    user: UserResponse | null,
    createdByUserId: string | null,
    isAuthEnabled: boolean,
): boolean {
    if (!isAuthEnabled && !user) {
        return true;
    }
    if (!user) {
        return false;
    }
    if (user.role === "admin") {
        return true;
    }
    if (user.role === "maintainer") {
        return createdByUserId !== null && createdByUserId === user.id;
    }
    return false;
}

/**
 * Returns the full list of API token scopes permitted for a user role.
 */
export function getAllowedApiScopeList(role: UserRole): ApiScope[] {
    return [...roleApiScopeMap[role]];
}

/**
 * Checks whether a specific API token scope is permitted for a user role.
 */
export function isScopeAllowedForRole(role: UserRole, scope: ApiScope): boolean {
    return roleApiScopeMap[role].includes(scope);
}
