import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { resolve } from "node:path";
import type { ModelProviderResponse, UserResponse } from "@proval/types";

if (process.env.PROVAL_MODEL_TEST_CHILD !== "1") {
    it("passes model provider integration in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_MODEL_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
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
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 1).toString("base64");
    const { Hono } = await import("hono");
    const { default: db, migrate, eq, instanceSettingTable, modelProviderTable, userTable } = await import("@proval/db");
    const { encrypt } = await import("../../util/encrypt.js");
    const { Sender } = await import("../../agent/llm/sender.js");
    const { ModelProviderService, createModelProviderSender } = await import("./model.service.js");
    const { modelProviderRouter } = await import("./model.routes.js");
    const {
        createModelProvider,
        updateModelProvider,
        findModelProviderById,
        listModelProviderModels,
        verifyModelProviderConfig,
    } = await import("./model.controller.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../packages/db/src/migration") });
    const app = new Hono();
    app.post("/model-provider", createModelProvider);
    app.post("/model-provider/verify", verifyModelProviderConfig);
    app.get("/model-provider/:id", findModelProviderById);
    app.put("/model-provider/:id", updateModelProvider);
    app.get("/model-provider/:id/models", listModelProviderModels);
    const config = {
        provider: "openai_responses",
        label: "Responses test",
        baseUrl: "https://llm.example/v1",
        apiKey: "test-key",
        timeoutSecond: 30,
    };
    const requestList: { url: string; body: Record<string, unknown>; timeoutSecond: string | null }[] = [];
    let failResponse = false;
    let incompleteReason: "max_output_tokens" | "content_filter" | undefined;
    let server: ReturnType<typeof Bun.serve>;
    let logSpy: ReturnType<typeof spyOn<typeof console, "log">>;

    beforeEach(() => {
        requestList.length = 0;
        failResponse = false;
        incompleteReason = undefined;
        logSpy = spyOn(console, "log").mockImplementation(() => {});
        server = Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            async fetch(request) {
                const url = request.url;
                requestList.push({
                    url,
                    body: request.method === "POST" ? ((await request.json()) as Record<string, unknown>) : {},
                    timeoutSecond: request.headers.get("x-stainless-timeout"),
                });
                if (url.endsWith("/responses")) {
                    const event = failResponse
                        ? {
                              type: "response.failed",
                              response: {
                                  status: "failed",
                                  error: { code: "invalid_prompt", message: "Model unavailable" },
                              },
                          }
                        : {
                              type: incompleteReason ? "response.incomplete" : "response.completed",
                              response: {
                                  id: "resp_test",
                                  status: incompleteReason ? "incomplete" : "completed",
                                  incomplete_details: incompleteReason ? { reason: incompleteReason } : null,
                                  output: incompleteReason
                                      ? []
                                      : [
                                            {
                                                type: "message",
                                                id: "msg_test",
                                                role: "assistant",
                                                status: "completed",
                                                content: [{ type: "output_text", text: "OK", annotations: [] }],
                                            },
                                        ],
                                  usage: {
                                      input_tokens: 10,
                                      output_tokens: 2,
                                      input_tokens_details: { cached_tokens: 5 },
                                  },
                              },
                          };
                    return new Response(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`, {
                        headers: { "content-type": "text/event-stream" },
                    });
                }
                if (url.endsWith("/chat/completions")) {
                    const frame = (choice: Record<string, unknown>) =>
                        `data: ${JSON.stringify({
                            id: "chat_test",
                            object: "chat.completion.chunk",
                            created: 0,
                            model: "test-model",
                            choices: [choice],
                        })}\n\n`;
                    return new Response(
                        frame({ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: null }) +
                            frame({ index: 0, delta: {}, finish_reason: "stop" }) +
                            "data: [DONE]\n\n",
                        { headers: { "content-type": "text/event-stream" } },
                    );
                }
                if (url.endsWith("/messages")) {
                    const message = {
                        id: "msg_test",
                        type: "message",
                        role: "assistant",
                        model: "test-model",
                        content: [],
                        stop_reason: null,
                        stop_sequence: null,
                        usage: { input_tokens: 10, output_tokens: 0 },
                    };
                    const sse = (payload: Record<string, unknown>) =>
                        `event: ${payload.type}\ndata: ${JSON.stringify(payload)}\n\n`;
                    return new Response(
                        sse({ type: "message_start", message }) +
                            sse({
                                type: "content_block_start",
                                index: 0,
                                content_block: { type: "text", text: "" },
                            }) +
                            sse({
                                type: "content_block_delta",
                                index: 0,
                                delta: { type: "text_delta", text: "OK" },
                            }) +
                            sse({ type: "content_block_stop", index: 0 }) +
                            sse({
                                type: "message_delta",
                                delta: { stop_reason: "end_turn", stop_sequence: null },
                                usage: { output_tokens: 2 },
                            }) +
                            sse({ type: "message_stop" }),
                        { headers: { "content-type": "text/event-stream" } },
                    );
                }
                if (url.endsWith("/models")) {
                    return Response.json({ object: "list", data: [{ id: "test-model" }] });
                }
                throw new Error(`Unexpected test request ${url}`);
            },
        });
        config.baseUrl = `${server.url}v1`;
    });

    afterEach(() => {
        server.stop(true);
        logSpy.mockRestore();
    });

    async function writeConfig(path: string, body: Record<string, unknown>, method = "POST") {
        return app.request(path, {
            method,
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
        });
    }

    describe("Responses provider integration", () => {
        it("saves and clears the provider concurrency limit", async () => {
            const created = await writeConfig("/model-provider", { ...config, requestConcurrency: 2 });
            expect(created.status).toBe(201);
            const provider = (await created.json()) as ModelProviderResponse;
            expect(provider.requestConcurrency).toBe(2);
            const updated = await writeConfig(`/model-provider/${provider.id}`, { requestConcurrency: 1 }, "PUT");
            expect(updated.status).toBe(200);
            expect(await updated.json()).toMatchObject({ requestConcurrency: 1 });
            const cleared = await writeConfig(`/model-provider/${provider.id}`, { requestConcurrency: null }, "PUT");
            expect(cleared.status).toBe(200);
            expect(await cleared.json()).toMatchObject({ requestConcurrency: null });
            expect((await new ModelProviderService().findById(provider.id)).requestConcurrency).toBeNull();
        });

        it("persists the selection and uses Responses for a saved provider", async () => {
            const created = await writeConfig("/model-provider", config);
            expect(created.status).toBe(201);
            const provider = (await created.json()) as ModelProviderResponse;
            expect(provider.provider).toBe("openai_responses");
            expect(provider).not.toHaveProperty("apiKey");

            const loaded = await app.request(`/model-provider/${provider.id}`);
            expect(await loaded.json()).toMatchObject({ provider: "openai_responses", timeoutSecond: 30 });
            const stored = await new ModelProviderService().findById(provider.id);
            const sender = createModelProviderSender(stored, "test-model", "high");
            const response = await sender.send([{ role: "user", content: "Review" }], []);
            expect(response.message.content).toBe("OK");
            expect(response.usage).toEqual({ inputToken: 10, outputToken: 2, cachedInputToken: 5 });
            expect(sender.getModel().provider).toBe("openai_responses");
            expect(sender.getModel().reasoningEffort).toBe("high");
            expect(requestList[0]).toMatchObject({
                url: `${config.baseUrl}/responses`,
                body: { model: "test-model", store: false, stream: true, reasoning: { effort: "high" } },
            });
            expect(requestList[0].body).not.toHaveProperty("max_output_tokens");

            const modelList = await app.request(`/model-provider/${provider.id}/models`);
            expect(await modelList.json()).toEqual({ models: [{ id: "test-model" }], source: "openai_compatible" });
        });

        it("allows changing an existing provider to Responses", async () => {
            const created = await writeConfig("/model-provider", { ...config, provider: "openai" });
            const provider = (await created.json()) as ModelProviderResponse;
            const updated = await writeConfig(
                `/model-provider/${provider.id}`,
                { provider: "openai_responses" },
                "PUT",
            );
            expect(updated.status).toBe(200);
            const loaded = await app.request(`/model-provider/${provider.id}`);
            expect(await loaded.json()).toMatchObject({ provider: "openai_responses" });
        });

        it("verifies Responses with the configured timeout and an output limit of one", async () => {
            const response = await writeConfig("/model-provider/verify", { ...config, modelName: "test-model" });
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({ success: true });
            expect(requestList).toHaveLength(1);
            expect(requestList[0]).toMatchObject({
                url: `${config.baseUrl}/responses`,
                body: { model: "test-model", stream: true, max_output_tokens: 1 },
                timeoutSecond: "30",
            });
        });

        it("accepts verification truncated by the Responses output limit", async () => {
            incompleteReason = "max_output_tokens";
            const response = await writeConfig("/model-provider/verify", { ...config, modelName: "test-model" });
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({ success: true });
        });

        it("rejects Responses verification truncated by content filtering", async () => {
            incompleteReason = "content_filter";
            const response = await writeConfig("/model-provider/verify", { ...config, modelName: "test-model" });
            expect(response.status).toBe(401);
            expect(await response.json()).toEqual({
                success: false,
                message: "OpenAI Responses generation incomplete (content_filter)",
            });
        });

        it("still rejects truncated Responses when no output limit was configured", async () => {
            incompleteReason = "max_output_tokens";
            const sender = new Sender({
                ...config,
                provider: "openai_responses",
                baseURL: config.baseUrl,
                model: "test-model",
            });
            await expect(sender.send([{ role: "user", content: "Hello" }], [])).rejects.toThrow(
                "OpenAI Responses generation incomplete (max_output_tokens)",
            );
        });

        it("does not report success when streamed verification fails", async () => {
            failResponse = true;
            const response = await writeConfig("/model-provider/verify", { ...config, modelName: "test-model" });
            expect(response.status).toBe(401);
            expect(await response.json()).toEqual({ success: false, message: "Model unavailable" });
        });

        it("rejects an invalid verification timeout before making a request", async () => {
            const response = await writeConfig("/model-provider/verify", {
                ...config,
                modelName: "test-model",
                timeoutSecond: 0,
            });
            expect(response.status).toBe(400);
            expect(requestList).toHaveLength(0);
        });

        it.each([
            ["openai", "/chat/completions"],
            ["anthropic", "/messages"],
        ] as const)("keeps the existing %s provider on its endpoint", async (provider, endpoint) => {
            const baseUrl = provider === "anthropic" ? String(server.url).replace(/\/$/, "") : config.baseUrl;
            const sender = new Sender({ ...config, provider, baseURL: baseUrl, model: "test-model" });
            expect((await sender.send([{ role: "user", content: "Hello" }], [])).message.content).toBe("OK");
            expect(requestList[0].url).toBe(`${config.baseUrl}${endpoint}`);
            if (provider === "anthropic") {
                expect(requestList[0].body.max_tokens).toBe(8192);
            } else {
                expect(requestList[0].body).not.toHaveProperty("max_tokens");
            }

            const response = await writeConfig("/model-provider/verify", {
                ...config,
                provider,
                baseUrl,
                modelName: "test-model",
            });
            expect(response.status).toBe(200);
            expect(requestList[1]).toMatchObject({
                url: `${config.baseUrl}${endpoint}`,
                body: { model: "test-model", max_tokens: 1 },
                timeoutSecond: "30",
            });
        });
    });

    describe("OpenCode quota", () => {
        it("reads percent from the inference usage response", async () => {
            const quotaRequestList: { url: string; authorization: string | null }[] = [];
            const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (input, init) => {
                quotaRequestList.push({
                    url: String(input),
                    authorization: new Headers(init?.headers).get("authorization"),
                });
                return Response.json({
                    usage: {
                        rolling: { status: "ok", percent: 0, resetsAt: "2026-11-11T08:03:29.000Z" },
                        weekly: { status: "ok", percent: 5, resetsAt: "2026-11-16T00:00:00.000Z" },
                        monthly: { status: "ok", percent: 90, resetsAt: "2026-11-13T04:26:29.000Z" },
                    },
                });
            }) as typeof fetch);
            try {
                const quota = await new ModelProviderService().getQuotaFromUrl(
                    "https://opencode.ai/inference/go/v1",
                    "test-key",
                );
                expect(quota).toEqual({
                    fiveHour: { usage: 0, resetAt: new Date("2026-11-11T08:03:29.000Z") },
                    weekly: { usage: 5, resetAt: new Date("2026-11-16T00:00:00.000Z") },
                    monthly: { usage: 90, resetAt: new Date("2026-11-13T04:26:29.000Z") },
                });
                expect(quotaRequestList).toEqual([
                    {
                        url: "https://opencode.ai/inference/go/v1/usage",
                        authorization: "Bearer test-key",
                    },
                ]);
                expect(
                    await new ModelProviderService().getQuotaFromUrl(
                        "https://opencode.ai/inference/google/v1beta/models/gemini-4-argon",
                        "test-key",
                    ),
                ).toBeNull();
                expect(quotaRequestList).toHaveLength(1);
            } finally {
                fetchSpy.mockRestore();
            }
        });
    });

    describe("z.ai quota", () => {
        it("reads credit and token windows without dropping a sibling", async () => {
            const resetAt = new Date(1_786_624_439_633);
            const bodyList = [
                {
                    success: true,
                    data: {
                        limits: [
                            {
                                type: "CREDIT_LIMIT",
                                unit: 3,
                                number: 5,
                                percentage: 40,
                                nextResetTime: resetAt.getTime(),
                            },
                            {
                                type: "CREDIT_LIMIT",
                                unit: 6,
                                number: 1,
                                percentage: 12,
                                nextResetTime: resetAt.getTime(),
                            },
                            {
                                type: "TIME_LIMIT",
                                unit: 5,
                                number: 1,
                                percentage: 99,
                                nextResetTime: resetAt.getTime(),
                            },
                        ],
                    },
                },
                {
                    success: true,
                    data: {
                        limits: [
                            { type: "TOKENS_LIMIT", unit: 3, percentage: 16, nextResetTime: resetAt.getTime() },
                            {
                                type: "TOKENS_LIMIT",
                                unit: 6,
                                number: 7,
                                percentage: 22,
                                nextResetTime: resetAt.getTime(),
                            },
                            { type: "CREDIT_LIMIT", unit: 3, number: 5, percentage: 100 },
                        ],
                    },
                },
            ];
            let callCount = 0;
            const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => {
                const body = bodyList[callCount] ?? bodyList[0];
                callCount += 1;
                return Response.json(body);
            }) as unknown as typeof fetch);
            try {
                const service = new ModelProviderService();
                expect(await service.getQuotaFromUrl("https://api.z.ai/api/paas/v4", "zai-key")).toEqual({
                    fiveHour: { usage: 40, resetAt },
                    weekly: { usage: 12, resetAt },
                });
                expect(await service.getQuotaFromUrl("https://api.z.ai/api/paas/v4", "zai-key")).toEqual({
                    fiveHour: { usage: 16, resetAt },
                    weekly: { usage: 22, resetAt },
                });
            } finally {
                fetchSpy.mockRestore();
            }
        });
    });

    describe("role and ownership protection", () => {
        function seedUser(id: string, role: UserResponse["role"]): UserResponse {
            const now = new Date();
            db.insert(userTable)
                .values({
                    id,
                    email: `${id}@example.test`,
                    passwordHash: "hash",
                    role,
                    name: id,
                    createdAt: now,
                    updatedAt: now,
                })
                .onConflictDoNothing()
                .run();
            return {
                id,
                email: `${id}@example.test`,
                role,
                name: id,
                createdAt: now,
                updatedAt: now,
            };
        }

        function setAuthEnabled(enabled: boolean) {
            const existing = db.select().from(instanceSettingTable).where(eq(instanceSettingTable.id, 1)).get();
            if (existing) {
                db.update(instanceSettingTable)
                    .set({ authEnabled: enabled })
                    .where(eq(instanceSettingTable.id, 1))
                    .run();
            } else {
                db.insert(instanceSettingTable)
                    .values({ id: 1, authEnabled: enabled, registrationEnabled: false })
                    .run();
            }
        }

        function createRoleApp(getActor: () => UserResponse | null) {
            const roleApp = new Hono<{ Variables: { user: UserResponse | null } }>();
            roleApp.use("*", async (c, next) => {
                c.set("user", getActor());
                await next();
            });
            roleApp.route("/model-provider", modelProviderRouter);
            return roleApp;
        }

        function seedOAuthProvider(createdByUserId: string | null, label: string) {
            return db
                .insert(modelProviderTable)
                .values({
                    provider: "openai_responses",
                    label,
                    baseUrl: "https://api.x.ai/v1",
                    timeoutSecond: 30,
                    authMethod: "xai_oauth",
                    oauthStatus: "authorized",
                    oauthCredential: encrypt(
                        JSON.stringify({
                            clientId: "test-client",
                            accessToken: "test-access",
                            refreshToken: "test-refresh",
                            expiresAt: Date.now() + 3600000,
                        }),
                    ),
                    createdByUserId,
                })
                .returning()
                .get();
        }

        async function sendJson(
            target: ReturnType<typeof createRoleApp>,
            path: string,
            method: string,
            body?: Record<string, unknown>,
            extraHeaders?: Record<string, string>,
        ) {
            return target.request(path, {
                method,
                headers: { "content-type": "application/json", ...extraHeaders },
                body: body ? JSON.stringify(body) : undefined,
            });
        }

        it("stores createdByUserId for maintainer and computes canEdit per caller", async () => {
            setAuthEnabled(true);
            const maintainerA = seedUser("maint-a", "maintainer");
            const maintainerB = seedUser("maint-b", "maintainer");
            const admin = seedUser("admin-1", "admin");
            const normalUser = seedUser("user-1", "user");

            let actor: UserResponse | null = maintainerA;
            const roleApp = createRoleApp(() => actor);

            const createdRes = await sendJson(roleApp, "/model-provider", "POST", {
                ...config,
                label: "Maintainer A Provider",
            });
            expect(createdRes.status).toBe(201);
            const created = (await createdRes.json()) as ModelProviderResponse;
            expect(created.createdByUserId).toBe(maintainerA.id);
            expect(created.canEdit).toBe(true);

            actor = maintainerB;
            const otherViewRes = await roleApp.request(`/model-provider/${created.id}`);
            expect(otherViewRes.status).toBe(200);
            expect(await otherViewRes.json()).toMatchObject({
                createdByUserId: maintainerA.id,
                canEdit: false,
            });

            actor = normalUser;
            const userListRes = await roleApp.request("/model-provider");
            expect(userListRes.status).toBe(200);
            const userList = (await userListRes.json()) as ModelProviderResponse[];
            expect(userList.find((p) => p.id === created.id)).toMatchObject({
                createdByUserId: maintainerA.id,
                canEdit: false,
            });

            actor = admin;
            const adminViewRes = await roleApp.request(`/model-provider/${created.id}`);
            expect(adminViewRes.status).toBe(200);
            expect(await adminViewRes.json()).toMatchObject({
                createdByUserId: maintainerA.id,
                canEdit: true,
            });
        });

        it("stores createdByUserId as null when authEnabled is false and no user is signed in", async () => {
            setAuthEnabled(false);
            const roleApp = createRoleApp(() => null);
            const createdRes = await sendJson(roleApp, "/model-provider", "POST", {
                ...config,
                label: "Anonymous Provider",
            });
            expect(createdRes.status).toBe(201);
            const created = (await createdRes.json()) as ModelProviderResponse;
            expect(created.createdByUserId).toBeNull();
            expect(created.canEdit).toBe(true);
        });

        it("allows maintainer to mutate only their own provider and returns 403 for others or null creator", async () => {
            setAuthEnabled(true);
            const admin = seedUser("admin-2", "admin");
            const maintainerA = seedUser("maint-2a", "maintainer");
            const maintainerB = seedUser("maint-2b", "maintainer");

            let actor: UserResponse | null = maintainerA;
            const roleApp = createRoleApp(() => actor);

            const ownRes = await sendJson(roleApp, "/model-provider", "POST", { ...config, label: "Own" });
            const own = (await ownRes.json()) as ModelProviderResponse;

            // Own mutations succeed
            expect((await sendJson(roleApp, `/model-provider/${own.id}`, "PUT", { label: "Own Updated" })).status).toBe(
                200,
            );
            expect(
                (await sendJson(roleApp, `/model-provider/${own.id}/api-key`, "PATCH", { value: "new-key" })).status,
            ).toBe(200);
            expect(
                (await sendJson(roleApp, `/model-provider/${own.id}/verify`, "POST", { modelName: "test-model" }))
                    .status,
            ).toBe(200);
            expect((await sendJson(roleApp, `/model-provider/${own.id}/rate-limit/reset`, "POST")).status).toBe(200);
            expect((await sendJson(roleApp, `/model-provider/${own.id}`, "DELETE")).status).toBe(200);

            // Seed providers owned by admin, maintainerB, and null (legacy)
            actor = admin;
            const adminProvider = (await (
                await sendJson(roleApp, "/model-provider", "POST", { ...config, label: "Admin Owned" })
            ).json()) as ModelProviderResponse;

            actor = maintainerB;
            const otherProvider = (await (
                await sendJson(roleApp, "/model-provider", "POST", { ...config, label: "Other Owned" })
            ).json()) as ModelProviderResponse;

            const legacyProvider = db
                .insert(modelProviderTable)
                .values({
                    provider: "openai",
                    label: "Legacy Null Creator",
                    baseUrl: config.baseUrl,
                    apiKey: encrypt("legacy-key"),
                    timeoutSecond: 30,
                    createdByUserId: null,
                })
                .returning()
                .get();

            actor = maintainerA;
            for (const targetId of [adminProvider.id, otherProvider.id, legacyProvider.id]) {
                expect((await sendJson(roleApp, `/model-provider/${targetId}`, "PUT", { label: "Hacked" })).status).toBe(
                    403,
                );
                expect(
                    (await sendJson(roleApp, `/model-provider/${targetId}/api-key`, "PATCH", { value: "hacked" }))
                        .status,
                ).toBe(403);
                expect(
                    (await sendJson(roleApp, `/model-provider/${targetId}/verify`, "POST", { modelName: "test-model" }))
                        .status,
                ).toBe(403);
                expect((await sendJson(roleApp, `/model-provider/${targetId}/rate-limit/reset`, "POST")).status).toBe(
                    403,
                );
                expect((await sendJson(roleApp, `/model-provider/${targetId}`, "DELETE")).status).toBe(403);
            }

            // Admin can edit and delete legacy provider with createdByUserId = null
            actor = admin;
            const adminLegacyView = (await (
                await roleApp.request(`/model-provider/${legacyProvider.id}`)
            ).json()) as ModelProviderResponse;
            expect(adminLegacyView.canEdit).toBe(true);
            expect(
                (await sendJson(roleApp, `/model-provider/${legacyProvider.id}`, "PUT", { label: "Admin Edited" }))
                    .status,
            ).toBe(200);
            expect((await sendJson(roleApp, `/model-provider/${legacyProvider.id}`, "DELETE")).status).toBe(200);
        });

        it("blocks maintainer from starting OAuth reauth for a provider owned by someone else before device flow", async () => {
            setAuthEnabled(true);
            const admin = seedUser("admin-3", "admin");
            const maintainer = seedUser("maint-3", "maintainer");
            const otherOAuth = seedOAuthProvider(admin.id, "Admin OAuth");
            const legacyOAuth = seedOAuthProvider(null, "Legacy OAuth");

            const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () => {
                throw new Error("Device flow should not start");
            }) as unknown as typeof fetch);

            try {
                const roleApp = createRoleApp(() => maintainer);
                for (const targetId of [otherOAuth.id, legacyOAuth.id]) {
                    const res = await sendJson(
                        roleApp,
                        "/model-provider/oauth/attempt",
                        "POST",
                        {
                            authMethod: "xai_oauth",
                            label: "Attempt",
                            timeoutSecond: 30,
                            modelProviderId: targetId,
                        },
                        { "X-Proval-OAuth": "1" },
                    );
                    expect(res.status).toBe(403);
                }
                expect(fetchSpy).not.toHaveBeenCalled();
            } finally {
                fetchSpy.mockRestore();
            }
        });

        it("returns 403 for user role on all model provider mutations while allowing reads with canEdit false", async () => {
            setAuthEnabled(true);
            const admin = seedUser("admin-4", "admin");
            const normalUser = seedUser("user-4", "user");
            let actor: UserResponse | null = admin;
            const roleApp = createRoleApp(() => actor);

            const created = (await (
                await sendJson(roleApp, "/model-provider", "POST", { ...config, label: "Admin Provider" })
            ).json()) as ModelProviderResponse;

            actor = normalUser;
            const listRes = await roleApp.request("/model-provider");
            expect(listRes.status).toBe(200);
            const list = (await listRes.json()) as ModelProviderResponse[];
            expect(list.every((item) => item.canEdit === false)).toBe(true);

            const detailRes = await roleApp.request(`/model-provider/${created.id}`);
            expect(detailRes.status).toBe(200);
            expect((await detailRes.json()).canEdit).toBe(false);

            expect((await sendJson(roleApp, "/model-provider", "POST", { ...config, label: "User Create" })).status).toBe(
                403,
            );
            expect(
                (await sendJson(roleApp, "/model-provider/verify", "POST", { ...config, modelName: "test-model" }))
                    .status,
            ).toBe(403);
            expect(
                (
                    await sendJson(
                        roleApp,
                        "/model-provider/oauth/attempt",
                        "POST",
                        { authMethod: "xai_oauth", label: "OAuth", timeoutSecond: 30 },
                        { "X-Proval-OAuth": "1" },
                    )
                ).status,
            ).toBe(403);
            expect(
                (
                    await sendJson(roleApp, "/model-provider/oauth/attempt/fake", "GET", undefined, {
                        "X-Proval-OAuth": "1",
                    })
                ).status,
            ).toBe(403);
            expect(
                (
                    await sendJson(roleApp, "/model-provider/oauth/attempt/fake", "DELETE", undefined, {
                        "X-Proval-OAuth": "1",
                    })
                ).status,
            ).toBe(403);
            expect(
                (await sendJson(roleApp, `/model-provider/${created.id}/verify`, "POST", { modelName: "test-model" }))
                    .status,
            ).toBe(403);
            expect((await sendJson(roleApp, `/model-provider/${created.id}`, "PUT", { label: "Edit" })).status).toBe(
                403,
            );
            expect(
                (await sendJson(roleApp, `/model-provider/${created.id}/api-key`, "PATCH", { value: "new-key" }))
                    .status,
            ).toBe(403);
            expect((await sendJson(roleApp, `/model-provider/${created.id}`, "DELETE")).status).toBe(403);
            expect((await sendJson(roleApp, `/model-provider/${created.id}/rate-limit/reset`, "POST")).status).toBe(
                403,
            );
        });
    });
}
