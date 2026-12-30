import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

if (process.env.PROVAL_ROUTE_PERMISSION_TEST_CHILD !== "1") {
    it("passes route permission tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: {
                ...process.env,
                PROVAL_ROUTE_PERMISSION_TEST_CHILD: "1",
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
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 19).toString("base64");

    const { default: db, eq, migrate, instanceSettingTable, sessionTable, userTable } = await import("@proval/db");
    const { apiApp } = await import("../../app.js");
    const { authService } = await import("./auth.service.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../packages/db/src/migration") });

    await authService.getOrCreateInstanceSetting();
    await db.update(instanceSettingTable).set({ authEnabled: true }).where(eq(instanceSettingTable.id, 1));

    await db.insert(userTable).values([
        { id: "admin-1", email: "admin@example.com", passwordHash: "x", role: "admin" },
        { id: "maintainer-1", email: "maintainer@example.com", passwordHash: "x", role: "maintainer" },
        { id: "user-1", email: "user@example.com", passwordHash: "x", role: "user" },
    ]);
    await db.insert(sessionTable).values([
        { token: "admin-session", userId: "admin-1", expiresAt: new Date(Date.now() + 60_000) },
        { token: "maintainer-session", userId: "maintainer-1", expiresAt: new Date(Date.now() + 60_000) },
        { token: "user-session", userId: "user-1", expiresAt: new Date(Date.now() + 60_000) },
    ]);

    function sendApiRequest(method: string, path: string, sessionToken?: string, body?: unknown) {
        const headerMap: Record<string, string> = {};
        if (sessionToken) {
            headerMap.Cookie = `proval_session=${sessionToken}`;
        }
        let serializedBody: string | undefined;
        if (body !== undefined) {
            headerMap["Content-Type"] = "application/json";
            serializedBody = JSON.stringify(body);
        }
        return apiApp.request(path, {
            method,
            headers: headerMap,
            body: serializedBody,
        });
    }

    describe("route permission enforcement", () => {
        it("returns 403 for user on repository, knowledge, access, and github mutations", async () => {
            const mutationRouteList: Array<{ method: string; path: string; body?: unknown }> = [
                { method: "POST", path: "/api/repository", body: { provider: "github" } },
                { method: "PUT", path: "/api/repository/1", body: {} },
                { method: "PATCH", path: "/api/repository/bulk", body: {} },
                { method: "PATCH", path: "/api/repository/1/webhook-secret", body: {} },
                { method: "PATCH", path: "/api/repository/1/webhook-signing-token", body: {} },
                { method: "POST", path: "/api/repository/1/refresh-path" },
                { method: "DELETE", path: "/api/repository/1" },
                { method: "PUT", path: "/api/knowledge/engine", body: {} },
                { method: "POST", path: "/api/knowledge/engine/test", body: {} },
                { method: "POST", path: "/api/knowledge/engine/reindex", body: {} },
                { method: "POST", path: "/api/knowledge/source", body: {} },
                { method: "POST", path: "/api/knowledge/source/test", body: {} },
                { method: "PUT", path: "/api/knowledge/source/1", body: {} },
                { method: "DELETE", path: "/api/knowledge/source/1" },
                { method: "POST", path: "/api/knowledge/source/1/test", body: {} },
                { method: "POST", path: "/api/knowledge/source/1/sync" },
                { method: "POST", path: "/api/access", body: {} },
                { method: "POST", path: "/api/github/app", body: {} },
            ];

            for (const route of mutationRouteList) {
                const response = await sendApiRequest(route.method, route.path, "user-session", route.body);
                expect(response.status).toBe(403);
            }
        });

        it("allows user on read routes and activity retry", async () => {
            const getRepositoryResponse = await sendApiRequest("GET", "/api/repository", "user-session");
            expect(getRepositoryResponse.status).toBe(200);

            const getAccessResponse = await sendApiRequest("GET", "/api/access", "user-session");
            expect(getAccessResponse.status).toBe(200);

            const getGithubAppResponse = await sendApiRequest("GET", "/api/github/app", "user-session");
            expect(getGithubAppResponse.status).toBe(200);

            const retryActivityResponse = await sendApiRequest("POST", "/api/activity/1/retry", "user-session");
            expect(retryActivityResponse.status).toBe(404);
        });

        it("returns 403 for maintainer on all access and github mutations", async () => {
            const adminMutationList: Array<{ method: string; path: string; body?: unknown }> = [
                { method: "POST", path: "/api/access", body: {} },
                { method: "PUT", path: "/api/access/1", body: {} },
                { method: "PATCH", path: "/api/access/1/access-token", body: {} },
                { method: "POST", path: "/api/access/test", body: {} },
                { method: "POST", path: "/api/access/1/test" },
                { method: "DELETE", path: "/api/access/1" },
                { method: "POST", path: "/api/github/app", body: {} },
                { method: "POST", path: "/api/github/app/test", body: {} },
                { method: "POST", path: "/api/github/app/callback", body: {} },
                { method: "POST", path: "/api/github/app/setup", body: {} },
                { method: "DELETE", path: "/api/github/app" },
                { method: "DELETE", path: "/api/github/app/1/installation/1" },
            ];

            for (const route of adminMutationList) {
                const response = await sendApiRequest(route.method, route.path, "maintainer-session", route.body);
                expect(response.status).toBe(403);
            }
        });

        it("allows maintainer past middleware on git reads and repository or knowledge mutations", async () => {
            const getAccessResponse = await sendApiRequest("GET", "/api/access", "maintainer-session");
            expect(getAccessResponse.status).toBe(200);

            const getGithubAppResponse = await sendApiRequest("GET", "/api/github/app", "maintainer-session");
            expect(getGithubAppResponse.status).toBe(200);

            const createRepoResponse = await sendApiRequest("POST", "/api/repository", "maintainer-session", {
                provider: "github",
            });
            expect(createRepoResponse.status).toBe(400);

            const createKnowledgeResponse = await sendApiRequest(
                "POST",
                "/api/knowledge/source",
                "maintainer-session",
                {},
            );
            expect(createKnowledgeResponse.status).toBe(400);
        });

        it("allows admin past middleware on access and github mutations", async () => {
            const createAccessResponse = await sendApiRequest("POST", "/api/access", "admin-session", {});
            expect(createAccessResponse.status).toBe(400);

            const createGithubAppResponse = await sendApiRequest("POST", "/api/github/app", "admin-session", {});
            expect(createGithubAppResponse.status).toBe(400);
        });

        it("allows mutations past requireRole when authEnabled is false and no cookie is sent", async () => {
            await db.update(instanceSettingTable).set({ authEnabled: false }).where(eq(instanceSettingTable.id, 1));
            try {
                const repoResponse = await sendApiRequest("POST", "/api/repository", undefined, {
                    provider: "github",
                });
                expect(repoResponse.status).toBe(400);

                const knowledgeResponse = await sendApiRequest("POST", "/api/knowledge/source", undefined, {});
                expect(knowledgeResponse.status).toBe(400);

                const accessResponse = await sendApiRequest("POST", "/api/access", undefined, {});
                expect(accessResponse.status).toBe(400);

                const githubResponse = await sendApiRequest("POST", "/api/github/app", undefined, {});
                expect(githubResponse.status).toBe(400);
            } finally {
                await db.update(instanceSettingTable).set({ authEnabled: true }).where(eq(instanceSettingTable.id, 1));
            }
        });
    });
}
