import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import { Hono } from "hono";
import type { AuthVariables } from "./auth.middleware.js";

// Keep the in-memory database isolated from the other API tests
if (process.env.PROVAL_USER_PROMPT_TEST_CHILD !== "1") {
    it("passes user prompt api tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_USER_PROMPT_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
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
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64");

    const { USER_PROMPT_MAX_LENGTH } = await import("@proval/types");
    const { default: db, eq, migrate, instanceSettingTable, sessionTable, userTable } = await import("@proval/db");
    const { resolveAuth } = await import("./auth.middleware.js");
    const { settingsRouter } = await import("./auth.routes.js");
    const { authService } = await import("./auth.service.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../packages/db/src/migration") });

    const app = new Hono<{ Variables: AuthVariables }>();
    app.use("*", resolveAuth);
    app.route("/settings", settingsRouter);

    await db.insert(userTable).values([
        { id: "admin", email: "admin@example.com", passwordHash: "x", role: "admin" },
        { id: "user", email: "user@example.com", passwordHash: "x", role: "user" },
    ]);
    await db.insert(sessionTable).values([
        { token: "admin-session", userId: "admin", expiresAt: new Date(Date.now() + 60_000) },
        { token: "user-session", userId: "user", expiresAt: new Date(Date.now() + 60_000) },
    ]);

    async function setSetting(values: Partial<typeof instanceSettingTable.$inferInsert>) {
        await authService.getOrCreateInstanceSetting();
        await db.update(instanceSettingTable).set(values).where(eq(instanceSettingTable.id, 1));
    }

    async function readSetting() {
        const [setting] = await db.select().from(instanceSettingTable).where(eq(instanceSettingTable.id, 1));
        return setting;
    }

    function putUserPromptRequest(body: unknown, sessionToken?: string) {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (sessionToken) {
            headers.Cookie = `proval_session=${sessionToken}`;
        }
        return app.request("/settings/user-prompt", {
            method: "PUT",
            headers,
            body: JSON.stringify(body),
        });
    }

    describe("PUT /settings/user-prompt", () => {
        it("allows anonymous requests when auth is off and leaves other settings alone", async () => {
            await setSetting({
                authEnabled: false,
                registrationEnabled: false,
                rerunInterruptedActivity: true,
                waitForRunningActivityOnShutdown: true,
                userPrompt: null,
            });

            const response = await putUserPromptRequest({ userPrompt: "  instance rules  " });

            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({
                userPrompt: "instance rules",
                isRerunInterruptedActivity: true,
                isWaitForRunningActivityOnShutdown: true,
            });
            const setting = await readSetting();
            expect(setting.userPrompt).toBe("instance rules");
            expect(setting.rerunInterruptedActivity).toBe(true);
            expect(setting.waitForRunningActivityOnShutdown).toBe(true);

            const getResponse = await app.request("/settings");
            expect(await getResponse.json()).toMatchObject({ userPrompt: "instance rules" });
        });

        it("returns 401 for anonymous requests when auth is on", async () => {
            await setSetting({ authEnabled: true, userPrompt: "keep" });

            const response = await putUserPromptRequest({ userPrompt: "nope" });

            expect(response.status).toBe(401);
            expect((await readSetting()).userPrompt).toBe("keep");
        });

        it("returns 403 for a non-admin user and does not read the body", async () => {
            await setSetting({ authEnabled: true, userPrompt: "keep" });

            const response = await putUserPromptRequest({ userPrompt: "nope" }, "user-session");

            expect(response.status).toBe(403);
            expect(await response.json()).toEqual({ error: "Admin access required" });
            expect((await readSetting()).userPrompt).toBe("keep");

            const malformed = await app.request("/settings/user-prompt", {
                method: "PUT",
                headers: { "Content-Type": "application/json", Cookie: "proval_session=user-session" },
                body: "{",
            });
            expect(malformed.status).toBe(403);
        });

        it("allows an admin user when auth is on", async () => {
            await setSetting({ authEnabled: true, userPrompt: "keep" });

            const response = await putUserPromptRequest({ userPrompt: "  admin rules  " }, "admin-session");

            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({ userPrompt: "admin rules" });
            expect((await readSetting()).userPrompt).toBe("admin rules");
        });

        it("returns 400 for invalid bodies without changing the value", async () => {
            await setSetting({
                authEnabled: false,
                registrationEnabled: false,
                rerunInterruptedActivity: true,
                waitForRunningActivityOnShutdown: true,
                userPrompt: "keep",
            });

            const missing = await putUserPromptRequest({});
            expect(missing.status).toBe(400);
            expect(await missing.json()).toEqual({ error: "Custom instructions are required" });

            const malformed = await app.request("/settings/user-prompt", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: "{",
            });
            expect(malformed.status).toBe(400);
            expect(await malformed.json()).toEqual({ error: "Custom instructions are required" });
            expect((await readSetting()).userPrompt).toBe("keep");

            const invalidBodyList: unknown[] = [
                42,
                { userPrompt: 42 },
                { userPrompt: "a".repeat(USER_PROMPT_MAX_LENGTH + 1) },
            ];
            for (const body of invalidBodyList) {
                const response = await putUserPromptRequest(body);
                expect(response.status).toBe(400);
                const setting = await readSetting();
                expect(setting.userPrompt).toBe("keep");
                expect(setting.rerunInterruptedActivity).toBe(true);
                expect(setting.waitForRunningActivityOnShutdown).toBe(true);
            }
        });

        it("keeps the existing PUT /settings route admin only", async () => {
            await setSetting({
                authEnabled: false,
                registrationEnabled: false,
                rerunInterruptedActivity: false,
                waitForRunningActivityOnShutdown: false,
            });

            const response = await app.request("/settings", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    isAuthEnabled: true,
                    isRegistrationEnabled: false,
                    isRerunInterruptedActivity: true,
                    isWaitForRunningActivityOnShutdown: true,
                }),
            });

            expect(response.status).toBe(401);
            expect((await readSetting()).authEnabled).toBe(false);
        });
    });
}
