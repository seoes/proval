import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { Hono } from "hono";
import { apiScopeValueList, type ApiScope, type UserResponse, type UserRole } from "@proval/types";
import type { AuthVariables } from "./auth.middleware.js";

// Point sqlite to memory when the repo .env file points to a missing data directory
process.env.DB_FILE_NAME = ":memory:";

const { authService } = await import("./auth.service.js");
const {
    canEditOwnedResource,
    getAllowedApiScopeList,
    isScopeAllowedForRole,
    requireRole,
} = await import("./permission.js");

function makeUser(id: string, role: UserRole): UserResponse {
    return {
        id,
        email: `${id}@example.com`,
        role,
        lastActiveAt: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    };
}

describe("canEditOwnedResource", () => {
    const admin = makeUser("admin-id", "admin");
    const maintainer = makeUser("m1", "maintainer");
    const regularUser = makeUser("user-id", "user");

    it("allows editing when auth is disabled in single user mode", () => {
        expect(canEditOwnedResource(null, null, false)).toBe(true);
    });

    it("denies editing when auth is enabled and user is null", () => {
        expect(canEditOwnedResource(null, "u1", true)).toBe(false);
    });

    it("allows admin to edit legacy and other user resources", () => {
        expect(canEditOwnedResource(admin, null, true)).toBe(true);
        expect(canEditOwnedResource(admin, "other", true)).toBe(true);
    });

    it("allows maintainer to edit only resources they created", () => {
        expect(canEditOwnedResource(maintainer, "m1", true)).toBe(true);
        expect(canEditOwnedResource(maintainer, null, true)).toBe(false);
        expect(canEditOwnedResource(maintainer, "other", true)).toBe(false);
    });

    it("denies regular user even when creator id matches", () => {
        expect(canEditOwnedResource(regularUser, "user-id", true)).toBe(false);
    });
});

describe("getAllowedApiScopeList and isScopeAllowedForRole", () => {
    it("gives admin every scope in apiScopeValueList", () => {
        const scopeList = getAllowedApiScopeList("admin");
        for (const scope of apiScopeValueList) {
            expect(scopeList).toContain(scope);
            expect(isScopeAllowedForRole("admin", scope)).toBe(true);
        }
        expect(scopeList).toHaveLength(apiScopeValueList.length);
    });

    it("gives maintainer operational write and read scopes while excluding access and settings write", () => {
        const scopeList = getAllowedApiScopeList("maintainer");
        const expectedList: ApiScope[] = [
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
        for (const scope of expectedList) {
            expect(scopeList).toContain(scope);
            expect(isScopeAllowedForRole("maintainer", scope)).toBe(true);
        }
        expect(scopeList).not.toContain("access:write");
        expect(scopeList).not.toContain("settings:write");
        expect(isScopeAllowedForRole("maintainer", "access:write")).toBe(false);
        expect(isScopeAllowedForRole("maintainer", "settings:write")).toBe(false);
    });

    it("gives regular user read scopes and activity write while excluding admin and resource writes", () => {
        const scopeList = getAllowedApiScopeList("user");
        const expectedList: ApiScope[] = [
            "repository:read",
            "activity:read",
            "activity:write",
            "model:read",
            "access:read",
            "settings:read",
            "knowledge:read",
        ];
        const excludedList: ApiScope[] = [
            "repository:write",
            "knowledge:write",
            "model:write",
            "access:write",
            "settings:write",
        ];
        for (const scope of expectedList) {
            expect(scopeList).toContain(scope);
            expect(isScopeAllowedForRole("user", scope)).toBe(true);
        }
        for (const scope of excludedList) {
            expect(scopeList).not.toContain(scope);
            expect(isScopeAllowedForRole("user", scope)).toBe(false);
        }
    });
});

describe("requireRole", () => {
    let settingSpy: ReturnType<typeof spyOn<typeof authService, "getOrCreateInstanceSetting">> | undefined;

    afterEach(() => {
        settingSpy?.mockRestore();
        settingSpy = undefined;
    });

    function buildApp(currentUser: UserResponse | null, allowedRoleList: UserRole[]) {
        const app = new Hono<{ Variables: AuthVariables }>();
        app.use("*", async (c, next) => {
            c.set("user", currentUser);
            c.set("apiScopeList", null);
            await next();
        });
        app.get("/protected", requireRole(allowedRoleList), (c) => c.json({ ok: true }));
        return app;
    }

    function mockAuthEnabled(authEnabled: boolean) {
        settingSpy = spyOn(authService, "getOrCreateInstanceSetting").mockResolvedValue({
            id: 1,
            authEnabled,
            registrationEnabled: false,
            rerunInterruptedActivity: false,
            waitForRunningActivityOnShutdown: false,
            defaultLanguage: null,
            userPrompt: null,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        });
    }

    it("allows through when authEnabled is false and user is null", async () => {
        mockAuthEnabled(false);
        const app = buildApp(null, ["admin", "maintainer"]);
        const response = await app.request("/protected");
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true });
    });

    it("returns 401 when authEnabled is true and user is null", async () => {
        mockAuthEnabled(true);
        const app = buildApp(null, ["admin", "maintainer"]);
        const response = await app.request("/protected");
        expect(response.status).toBe(401);
    });

    it("returns 403 for user role when not in allowedRoleList", async () => {
        const app = buildApp(makeUser("u1", "user"), ["admin", "maintainer"]);
        const response = await app.request("/protected");
        expect(response.status).toBe(403);
    });

    it("calls next for maintainer and admin", async () => {
        const maintainerApp = buildApp(makeUser("m1", "maintainer"), ["admin", "maintainer"]);
        const maintainerResponse = await maintainerApp.request("/protected");
        expect(maintainerResponse.status).toBe(200);
        expect(await maintainerResponse.json()).toEqual({ ok: true });

        const adminApp = buildApp(makeUser("a1", "admin"), ["admin", "maintainer"]);
        const adminResponse = await adminApp.request("/protected");
        expect(adminResponse.status).toBe(200);
        expect(await adminResponse.json()).toEqual({ ok: true });
    });
});
