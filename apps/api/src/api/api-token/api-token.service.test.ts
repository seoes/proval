import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

if (process.env.PROVAL_API_TOKEN_TEST_CHILD !== "1") {
    process.env.DB_FILE_NAME = ":memory:";
    const { apiTokenService } = await import("./api-token.service.js");

    const MAX_EXPIRES_IN_DAY = 36500;

    describe("hashSecret", () => {
        test("is stable for the same input", async () => {
            expect(await apiTokenService.hashSecret("prv_abc")).toBe(await apiTokenService.hashSecret("prv_abc"));
        });

        test("differs for different input", async () => {
            expect(await apiTokenService.hashSecret("prv_abc")).not.toBe(await apiTokenService.hashSecret("prv_abd"));
        });

        test("produces a 64 character hex digest", async () => {
            const digest = await apiTokenService.hashSecret("prv_abc");
            expect(digest).toMatch(/^[0-9a-f]{64}$/);
        });
    });

    describe("parseScopeList", () => {
        test("reads a comma separated list and trims it", () => {
            expect(apiTokenService.parseScopeList("repository:read, activity:read")).toEqual([
                "repository:read",
                "activity:read",
            ]);
        });

        test("drops anything not a known scope", () => {
            expect(apiTokenService.parseScopeList("repository:read,repository:delete,nonsense")).toEqual([
                "repository:read",
            ]);
        });

        test("reads an empty column as no scope", () => {
            expect(apiTokenService.parseScopeList("")).toEqual([]);
        });
    });

    describe("isScopeListValid", () => {
        test("rejects an empty list, because a token with no scope can reach nothing", () => {
            expect(apiTokenService.isScopeListValid([])).toBe(false);
        });

        test("rejects a list holding an unknown scope", () => {
            expect(apiTokenService.isScopeListValid(["repository:read", "repository:delete"])).toBe(false);
        });

        test("accepts a known subset", () => {
            expect(apiTokenService.isScopeListValid(["repository:read", "activity:read"])).toBe(true);
        });
    });

    describe("validateExpiresInDay", () => {
        test("accepts an absent expiry, which means the token never expires", () => {
            expect(apiTokenService.validateExpiresInDay(null)).toBeNull();
            expect(apiTokenService.validateExpiresInDay(undefined)).toBeNull();
        });

        test("accepts a positive whole number of days", () => {
            expect(apiTokenService.validateExpiresInDay(1)).toBeNull();
            expect(apiTokenService.validateExpiresInDay(90)).toBeNull();
            expect(apiTokenService.validateExpiresInDay(MAX_EXPIRES_IN_DAY)).toBeNull();
        });

        test("rejects zero and negatives rather than reading them as no expiry", () => {
            // The service treats these as falsy and mints a permanent token, which
            // is the failure this validator exists to prevent.
            expect(apiTokenService.validateExpiresInDay(0)).not.toBeNull();
            expect(apiTokenService.validateExpiresInDay(-1)).not.toBeNull();
        });

        test("rejects a value that is not a number", () => {
            expect(apiTokenService.validateExpiresInDay("abc")).not.toBeNull();
            expect(apiTokenService.validateExpiresInDay("30")).not.toBeNull();
            expect(apiTokenService.validateExpiresInDay(true)).not.toBeNull();
            expect(apiTokenService.validateExpiresInDay({})).not.toBeNull();
        });

        test("rejects a fractional day count", () => {
            expect(apiTokenService.validateExpiresInDay(1.5)).not.toBeNull();
        });

        test("rejects values that would overflow the expiry date", () => {
            // Date.now() plus this many milliseconds is not a representable date,
            // so the insert would receive an Invalid Date.
            expect(apiTokenService.validateExpiresInDay(Number.MAX_SAFE_INTEGER)).not.toBeNull();
            expect(apiTokenService.validateExpiresInDay(MAX_EXPIRES_IN_DAY + 1)).not.toBeNull();
            expect(apiTokenService.validateExpiresInDay(Number.POSITIVE_INFINITY)).not.toBeNull();
            expect(apiTokenService.validateExpiresInDay(Number.NaN)).not.toBeNull();
        });

        test("names the accepted range in the message, so the caller can correct it", () => {
            expect(apiTokenService.validateExpiresInDay(0)).toContain(String(MAX_EXPIRES_IN_DAY));
        });
    });

    describe("the bound is actually safe", () => {
        test("the maximum day count still produces a valid date", () => {
            const at = new Date(Date.now() + MAX_EXPIRES_IN_DAY * 24 * 60 * 60 * 1000);
            expect(Number.isNaN(at.getTime())).toBe(false);
        });
    });

    test("passes api token role enforcement tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: {
                ...process.env,
                PROVAL_API_TOKEN_TEST_CHILD: "1",
                DB_FILE_NAME: ":memory:",
            },
            stdout: "pipe",
            stderr: "pipe",
        });
        if (result.exitCode !== 0) {
            throw new Error(result.stdout.toString() + result.stderr.toString());
        }
        expect(result.exitCode).toBe(0);
    }, 30000);
} else {
    process.env.DB_FILE_NAME = ":memory:";
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 17).toString("base64");

    const { default: db, eq, migrate, instanceSettingTable, sessionTable, userTable } = await import("@proval/db");
    const { apiRouter } = await import("../routes.js");
    const { authService } = await import("../auth/auth.service.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../packages/db/src/migration") });

    await authService.getOrCreateInstanceSetting();
    await db.update(instanceSettingTable).set({ authEnabled: true }).where(eq(instanceSettingTable.id, 1));

    await db.insert(userTable).values([
        { id: "admin-1", email: "admin1@example.com", passwordHash: "x", role: "admin" },
        { id: "admin-2", email: "admin2@example.com", passwordHash: "x", role: "admin" },
        { id: "maintainer-1", email: "maintainer1@example.com", passwordHash: "x", role: "maintainer" },
        { id: "user-1", email: "user1@example.com", passwordHash: "x", role: "user" },
    ]);
    await db.insert(sessionTable).values([
        { token: "admin-1-session", userId: "admin-1", expiresAt: new Date(Date.now() + 60_000) },
        { token: "admin-2-session", userId: "admin-2", expiresAt: new Date(Date.now() + 60_000) },
        { token: "maintainer-session", userId: "maintainer-1", expiresAt: new Date(Date.now() + 60_000) },
        { token: "user-session", userId: "user-1", expiresAt: new Date(Date.now() + 60_000) },
    ]);

    function postApiToken(scopeList: string[], sessionToken: string) {
        return apiRouter.request("/api-token", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Cookie: `proval_session=${sessionToken}`,
            },
            body: JSON.stringify({
                name: "test-token",
                scopeList,
                expiresInDay: null,
            }),
        });
    }

    describe("API token role enforcement", () => {
        test("rejects user creating a token with repository:write", async () => {
            const response = await postApiToken(["repository:write"], "user-session");
            expect(response.status).toBe(403);
            expect(await response.json()).toEqual({ error: "Api token scope exceeds user role" });
        });

        test("rejects maintainer creating a token with access:write or settings:write", async () => {
            const accessResponse = await postApiToken(["access:write"], "maintainer-session");
            expect(accessResponse.status).toBe(403);
            expect(await accessResponse.json()).toEqual({ error: "Api token scope exceeds user role" });

            const settingsResponse = await postApiToken(["settings:write"], "maintainer-session");
            expect(settingsResponse.status).toBe(403);
            expect(await settingsResponse.json()).toEqual({ error: "Api token scope exceeds user role" });
        });

        test("allows maintainer creating a token with model:write and repository:write", async () => {
            const response = await postApiToken(["model:write", "repository:write"], "maintainer-session");
            expect(response.status).toBe(201);
            const payload = (await response.json()) as { token: { scopeList: string[] }; secret: string };
            expect(payload.token.scopeList).toEqual(["model:write", "repository:write"]);
            expect(payload.secret).toMatch(/^prv_/);
        });

        test("denies access:write token on POST /access once admin is demoted to maintainer or user", async () => {
            const createResponse = await postApiToken(["access:write"], "admin-1-session");
            expect(createResponse.status).toBe(201);
            const { secret } = (await createResponse.json()) as { secret: string };

            const whileAdminResponse = await apiRouter.request("/access", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${secret}`,
                },
                body: JSON.stringify({}),
            });
            expect(whileAdminResponse.status).toBe(400);

            const demoteToMaintainer = await apiRouter.request("/user/admin-1/role", {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Cookie: "proval_session=admin-2-session",
                },
                body: JSON.stringify({ role: "maintainer" }),
            });
            expect(demoteToMaintainer.status).toBe(200);

            const asMaintainerResponse = await apiRouter.request("/access", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${secret}`,
                },
                body: JSON.stringify({}),
            });
            expect(asMaintainerResponse.status).toBe(403);
            expect(await asMaintainerResponse.json()).toEqual({
                error: "User role is missing the access:write permission",
            });

            const demoteToUser = await apiRouter.request("/user/admin-1/role", {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Cookie: "proval_session=admin-2-session",
                },
                body: JSON.stringify({ role: "user" }),
            });
            expect(demoteToUser.status).toBe(200);

            const asUserResponse = await apiRouter.request("/access", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${secret}`,
                },
                body: JSON.stringify({}),
            });
            expect(asUserResponse.status).toBe(403);
            expect(await asUserResponse.json()).toEqual({
                error: "User role is missing the access:write permission",
            });
        });
    });
}
