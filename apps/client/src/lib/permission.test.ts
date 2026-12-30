import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { apiScopeValueList } from "@proval/types";
import type { AuthMeResponse, UserRole } from "@proval/types";
import {
    canCreateModelProvider,
    canManageGitProvider,
    canManageInstanceSettings,
    canManageKnowledge,
    canManageRepository,
    getAllowedApiScopeList,
} from "./permission.js";

function buildAuth(role: UserRole | null, isAuthEnabled = true): AuthMeResponse {
    return {
        user: role
            ? {
                  id: "user-1",
                  email: `${role}@example.com`,
                  role,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                  lastActiveAt: null,
              }
            : null,
        isAuthEnabled,
        isRegistrationEnabled: false,
        isSetupRequired: false,
    };
}

describe("client permission helper", () => {
    test("allows all actions when auth is disabled and user is null", () => {
        const auth = buildAuth(null, false);
        assert.equal(canManageRepository(auth), true);
        assert.equal(canManageKnowledge(auth), true);
        assert.equal(canManageGitProvider(auth), true);
        assert.equal(canCreateModelProvider(auth), true);
        assert.equal(canManageInstanceSettings(auth), true);
    });

    test("denies all actions when auth is enabled and user is null", () => {
        const auth = buildAuth(null, true);
        assert.equal(canManageRepository(auth), false);
        assert.equal(canManageKnowledge(auth), false);
        assert.equal(canManageGitProvider(auth), false);
        assert.equal(canCreateModelProvider(auth), false);
        assert.equal(canManageInstanceSettings(auth), false);
    });

    test("admin can manage everything", () => {
        const auth = buildAuth("admin");
        assert.equal(canManageRepository(auth), true);
        assert.equal(canManageKnowledge(auth), true);
        assert.equal(canManageGitProvider(auth), true);
        assert.equal(canCreateModelProvider(auth), true);
        assert.equal(canManageInstanceSettings(auth), true);
    });

    test("maintainer can manage repo, knowledge, and create model provider only", () => {
        const auth = buildAuth("maintainer");
        assert.equal(canManageRepository(auth), true);
        assert.equal(canManageKnowledge(auth), true);
        assert.equal(canCreateModelProvider(auth), true);
        assert.equal(canManageGitProvider(auth), false);
        assert.equal(canManageInstanceSettings(auth), false);
    });

    test("user is read-only across management helpers", () => {
        const auth = buildAuth("user");
        assert.equal(canManageRepository(auth), false);
        assert.equal(canManageKnowledge(auth), false);
        assert.equal(canCreateModelProvider(auth), false);
        assert.equal(canManageGitProvider(auth), false);
        assert.equal(canManageInstanceSettings(auth), false);
    });

    test("getAllowedApiScopeList matches role matrix", () => {
        assert.deepEqual(getAllowedApiScopeList("admin"), [...apiScopeValueList]);

        const maintainerScopeList = getAllowedApiScopeList("maintainer");
        assert.ok(maintainerScopeList.includes("repository:write"));
        assert.ok(maintainerScopeList.includes("model:write"));
        assert.ok(maintainerScopeList.includes("knowledge:write"));
        assert.ok(maintainerScopeList.includes("activity:write"));
        assert.ok(!maintainerScopeList.includes("access:write"));
        assert.ok(!maintainerScopeList.includes("settings:write"));

        const userScopeList = getAllowedApiScopeList("user");
        assert.ok(userScopeList.includes("activity:write"));
        assert.ok(userScopeList.includes("repository:read"));
        assert.ok(!userScopeList.includes("repository:write"));
        assert.ok(!userScopeList.includes("model:write"));
        assert.ok(!userScopeList.includes("knowledge:write"));
        assert.ok(!userScopeList.includes("access:write"));
        assert.ok(!userScopeList.includes("settings:write"));
    });
});
