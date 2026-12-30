import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import type { AuthVariables } from "./auth.middleware.js";

if (process.env.PROVAL_USER_ROLE_TEST_CHILD !== "1") {
    it("passes user role api tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: {
                ...process.env,
                PROVAL_USER_ROLE_TEST_CHILD: "1",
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

    const { Hono } = await import("hono");
    const { default: db, eq, migrate, instanceSettingTable, sessionTable, userTable } = await import("@proval/db");
    const { apiRouter } = await import("../routes.js");
    const { checkIfAdmin } = await import("./auth.middleware.js");
    const { updateUserRole } = await import("./auth.controller.js");
    const { authService } = await import("./auth.service.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../packages/db/src/migration") });

    await authService.getOrCreateInstanceSetting();
    await db.update(instanceSettingTable).set({ authEnabled: true }).where(eq(instanceSettingTable.id, 1));

    await db.insert(userTable).values([
        { id: "admin-1", email: "admin1@example.com", passwordHash: "x", role: "admin" },
        { id: "maintainer-1", email: "maintainer1@example.com", passwordHash: "x", role: "maintainer" },
        { id: "user-1", email: "user1@example.com", passwordHash: "x", role: "user" },
    ]);
    await db.insert(sessionTable).values([
        { token: "admin-session", userId: "admin-1", expiresAt: new Date(Date.now() + 60_000) },
        { token: "maintainer-session", userId: "maintainer-1", expiresAt: new Date(Date.now() + 60_000) },
        { token: "user-session", userId: "user-1", expiresAt: new Date(Date.now() + 60_000) },
    ]);

    function patchUserRole(targetId: string, body: unknown, sessionToken?: string) {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (sessionToken) {
            headers.Cookie = `proval_session=${sessionToken}`;
        }
        return apiRouter.request(`/user/${targetId}/role`, {
            method: "PATCH",
            headers,
            body: typeof body === "string" ? body : JSON.stringify(body),
        });
    }

    describe("PATCH /user/:id/role", () => {
        it("allows admin to promote a user to maintainer and returns 200", async () => {
            const response = await patchUserRole("user-1", { role: "maintainer" }, "admin-session");
            expect(response.status).toBe(200);
            const payload = await response.json();
            expect(payload).toMatchObject({
                id: "user-1",
                email: "user1@example.com",
                role: "maintainer",
            });

            const [stored] = await db.select().from(userTable).where(eq(userTable.id, "user-1"));
            expect(stored?.role).toBe("maintainer");

            // Restore to user for subsequent tests
            const restoreResponse = await patchUserRole("user-1", { role: "user" }, "admin-session");
            expect(restoreResponse.status).toBe(200);
        });

        it("returns 400 for an invalid role", async () => {
            const invalidResponse = await patchUserRole("user-1", { role: "owner" }, "admin-session");
            expect(invalidResponse.status).toBe(400);

            const missingResponse = await patchUserRole("user-1", {}, "admin-session");
            expect(missingResponse.status).toBe(400);

            const malformedResponse = await patchUserRole("user-1", "{", "admin-session");
            expect(malformedResponse.status).toBe(400);
        });

        it("returns 404 for a nonexistent user ID", async () => {
            const response = await patchUserRole("missing-user", { role: "maintainer" }, "admin-session");
            expect(response.status).toBe(404);
            expect(await response.json()).toEqual({ error: "User not found" });
        });

        it("returns 409 when admin attempts to change their own role", async () => {
            const response = await patchUserRole("admin-1", { role: "maintainer" }, "admin-session");
            expect(response.status).toBe(409);
            expect(await response.json()).toEqual({ error: "Cannot change the signed-in user role" });
        });

        it("returns 409 when attempting to demote the last admin", async () => {
            await expect(authService.updateUserRole("admin-1", "maintainer", "external-actor")).rejects.toThrow(
                "Cannot demote the last admin",
            );

            const isolatedApp = new Hono<{ Variables: AuthVariables }>();
            isolatedApp.use("*", async (c, next) => {
                c.set("user", {
                    id: "external-actor",
                    email: "external@example.com",
                    role: "admin",
                    createdAt: new Date("2026-01-01T00:00:00.000Z"),
                    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
                    lastActiveAt: null,
                });
                c.set("apiScopeList", null);
                await next();
            });
            isolatedApp.patch("/user/:id/role", checkIfAdmin, updateUserRole);

            const response = await isolatedApp.request("/user/admin-1/role", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ role: "user" }),
            });
            expect(response.status).toBe(409);
            expect(await response.json()).toEqual({ error: "Cannot demote the last admin" });
        });

        it("returns 403 when maintainer or user calls PATCH /user/:id/role", async () => {
            const maintainerResponse = await patchUserRole("user-1", { role: "admin" }, "maintainer-session");
            expect(maintainerResponse.status).toBe(403);
            expect(await maintainerResponse.json()).toEqual({ error: "Admin access required" });

            const userResponse = await patchUserRole("maintainer-1", { role: "user" }, "user-session");
            expect(userResponse.status).toBe(403);
            expect(await userResponse.json()).toEqual({ error: "Admin access required" });
        });

        it("returns 401 when unauthenticated even if authEnabled is false", async () => {
            await db.update(instanceSettingTable).set({ authEnabled: false }).where(eq(instanceSettingTable.id, 1));
            try {
                const response = await patchUserRole("user-1", { role: "maintainer" });
                expect(response.status).toBe(401);
            } finally {
                await db.update(instanceSettingTable).set({ authEnabled: true }).where(eq(instanceSettingTable.id, 1));
            }
        });
    });
}
