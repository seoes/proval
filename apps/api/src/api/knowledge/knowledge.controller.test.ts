import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { resolve } from "node:path";

if (process.env.PROVAL_KNOWLEDGE_CONTROLLER_TEST_CHILD !== "1") {
    it("passes knowledge controller tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: {
                ...process.env,
                PROVAL_KNOWLEDGE_CONTROLLER_TEST_CHILD: "1",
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
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 42).toString("base64");

    const { Hono } = await import("hono");
    const {
        default: db,
        ensureKnowledgeChunkFtsTable,
        eq,
        knowledgeChunkTable,
        knowledgeEngineTable,
        knowledgeNoteTable,
        knowledgeSourceTable,
        migrate,
        modelProviderTable,
    } = await import("@proval/db");
    const { decrypt, encrypt } = await import("../../util/encrypt.js");
    const { abortActiveKnowledgeReindex } = await import("../../knowledge/embedding.service.js");
    const { knowledgeRouter } = await import("./knowledge.routes.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../packages/db/src/migration") });
    ensureKnowledgeChunkFtsTable(db.$client);

    const app = new Hono();
    app.route("/knowledge", knowledgeRouter);

    type CapturedRequest = {
        path: string;
        method: string;
        authorization: string | null;
        customHeader: string | null;
        body: unknown;
    };

    const capturedRequestList: CapturedRequest[] = [];
    let ragResponseStatus = 200;
    let ragResponsePayload: unknown = {
        results: [
            {
                title: "Auth Guide",
                path: "docs/auth.md",
                headingPath: "Token",
                content: "Use bearer tokens for API access.",
                score: 0.91,
                url: "https://wiki.example/auth",
            },
        ],
    };
    let slowEmbeddingStarted: (() => void) | null = null;
    let slowEmbeddingAbortSeen = false;

    const mockServer = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(req) {
            const url = new URL(req.url);
            const rawBody = await req.text();
            let parsedBody: unknown = null;
            if (rawBody) {
                try {
                    parsedBody = JSON.parse(rawBody);
                } catch {
                    parsedBody = rawBody;
                }
            }
            capturedRequestList.push({
                path: url.pathname,
                method: req.method,
                authorization: req.headers.get("authorization"),
                customHeader: req.headers.get("x-rag-key"),
                body: parsedBody,
            });

            if (url.pathname.endsWith("/embeddings-slow/embeddings")) {
                slowEmbeddingStarted?.();
                await new Promise<void>((resolvePromise) => {
                    const timer = setTimeout(resolvePromise, 5000);
                    req.signal.addEventListener(
                        "abort",
                        () => {
                            slowEmbeddingAbortSeen = true;
                            clearTimeout(timer);
                            resolvePromise();
                        },
                        { once: true },
                    );
                });
                return Response.json({
                    object: "list",
                    data: [{ object: "embedding", index: 0, embedding: [1, 0, 0] }],
                    model: "slow-embed",
                    usage: { prompt_tokens: 1, total_tokens: 1 },
                });
            }

            if (url.pathname.endsWith("/embeddings")) {
                const input =
                    parsedBody && typeof parsedBody === "object" && "input" in parsedBody
                        ? (parsedBody as { input: string | string[] }).input
                        : ["probe"];
                const inputList = Array.isArray(input) ? input : [input];
                return Response.json({
                    object: "list",
                    data: inputList.map((_, index) => ({
                        object: "embedding",
                        index,
                        embedding: [0.6, 0.8, 0],
                    })),
                    model: "test-embed",
                    usage: { prompt_tokens: inputList.length, total_tokens: inputList.length },
                });
            }

            if (url.pathname.startsWith("/rag")) {
                return new Response(JSON.stringify(ragResponsePayload), {
                    status: ragResponseStatus,
                    headers: { "Content-Type": "application/json" },
                });
            }

            return new Response("Not Found", { status: 404 });
        },
    });

    const mockBaseUrl = `http://127.0.0.1:${mockServer.port}`;

    async function requestJson(
        path: string,
        init: RequestInit = {},
    ): Promise<{ status: number; body: Record<string, unknown> | unknown[] }> {
        const res = await app.request(path, init);
        const text = await res.text();
        const body = text ? (JSON.parse(text) as Record<string, unknown> | unknown[]) : {};
        return { status: res.status, body };
    }

    function sendJson(path: string, method: string, payload?: unknown) {
        const headers: Record<string, string> = {};
        const init: RequestInit = { method, headers };
        if (payload !== undefined) {
            headers["Content-Type"] = "application/json";
            init.body = JSON.stringify(payload);
        }
        return requestJson(path, init);
    }

    async function seedInternalChunk() {
        const [source] = await db
            .insert(knowledgeSourceTable)
            .values({
                name: "Docs",
                sourceType: "local_directory",
                localPath: "/tmp/docs",
                enabled: true,
            })
            .returning();
        const [note] = await db
            .insert(knowledgeNoteTable)
            .values({
                sourceId: source.id,
                path: "guide.md",
                title: "Guide",
                content: "# Guide\n\nToken auth steps.",
                contentHash: "hash-note-1",
                linkList: [],
            })
            .returning();
        await db.insert(knowledgeChunkTable).values({
            noteId: note.id,
            sourceId: source.id,
            chunkIndex: 0,
            headingPath: "Guide",
            content: "Token auth steps.",
            contentHash: "hash-chunk-1",
        });
    }

    beforeEach(async () => {
        abortActiveKnowledgeReindex();
        capturedRequestList.length = 0;
        ragResponseStatus = 200;
        ragResponsePayload = {
            results: [
                {
                    title: "Auth Guide",
                    path: "docs/auth.md",
                    headingPath: "Token",
                    content: "Use bearer tokens for API access.",
                    score: 0.91,
                    url: "https://wiki.example/auth",
                },
            ],
        };
        slowEmbeddingStarted = null;
        slowEmbeddingAbortSeen = false;

        db.$client.exec(
            "DELETE FROM knowledge_chunk_fts; DELETE FROM knowledge_chunk; DELETE FROM knowledge_note; DELETE FROM knowledge_source; DELETE FROM knowledge_engine; DELETE FROM model_provider;",
        );
    });

    afterAll(() => {
        abortActiveKnowledgeReindex();
        mockServer.stop(true);
        db.$client.close();
    });

    describe("knowledge engine routes", () => {
        it("GET /knowledge/engine returns default FTS engine without leaking customApiKey", async () => {
            const { status, body } = await requestJson("/knowledge/engine");
            expect(status).toBe(200);
            const engine = body as Record<string, unknown>;
            expect(engine.mode).toBe("fts");
            expect(engine.connectionType).toBe("model_provider");
            expect(engine.hasCustomApiKey).toBe(false);
            expect("customApiKey" in engine).toBe(false);
        });

        it("PUT /knowledge/engine validates OpenAI compatible API key model providers", async () => {
            const [openaiProvider] = await db
                .insert(modelProviderTable)
                .values({
                    provider: "openai",
                    label: "OpenAI",
                    baseUrl: `${mockBaseUrl}/openai`,
                    apiKey: encrypt("openai-secret"),
                    authMethod: "api_key",
                })
                .returning();
            const [anthropicProvider] = await db
                .insert(modelProviderTable)
                .values({
                    provider: "anthropic",
                    label: "Anthropic",
                    baseUrl: `${mockBaseUrl}/anthropic`,
                    apiKey: encrypt("anthropic-secret"),
                    authMethod: "api_key",
                })
                .returning();
            const [oauthProvider] = await db
                .insert(modelProviderTable)
                .values({
                    provider: "openai_responses",
                    label: "OAuth",
                    baseUrl: `${mockBaseUrl}/oauth`,
                    authMethod: "openai_oauth",
                })
                .returning();

            const anthropicRes = await sendJson("/knowledge/engine", "PUT", {
                mode: "hybrid",
                connectionType: "model_provider",
                modelProviderId: anthropicProvider.id,
                embeddingModel: "text-embedding-3-small",
            });
            expect(anthropicRes.status).toBe(400);

            const oauthRes = await sendJson("/knowledge/engine", "PUT", {
                mode: "hybrid",
                connectionType: "model_provider",
                modelProviderId: oauthProvider.id,
                embeddingModel: "text-embedding-3-small",
            });
            expect(oauthRes.status).toBe(400);

            const missingRes = await sendJson("/knowledge/engine", "PUT", {
                mode: "hybrid",
                connectionType: "model_provider",
                modelProviderId: 9999,
                embeddingModel: "text-embedding-3-small",
            });
            expect(missingRes.status).toBe(400);

            const validRes = await sendJson("/knowledge/engine", "PUT", {
                mode: "hybrid",
                connectionType: "model_provider",
                modelProviderId: openaiProvider.id,
                embeddingModel: "text-embedding-3-small",
            });
            expect(validRes.status).toBe(200);
            const updated = validRes.body as Record<string, unknown>;
            expect(updated.mode).toBe("hybrid");
            expect(updated.modelProviderId).toBe(openaiProvider.id);
            expect("customApiKey" in updated).toBe(false);
        });

        it("PUT /knowledge/engine encrypts customApiKey and clears it when customBaseUrl changes without a new key", async () => {
            const firstKey = "sk-custom-secret-value-111";
            const createRes = await sendJson("/knowledge/engine", "PUT", {
                mode: "hybrid",
                connectionType: "custom",
                customBaseUrl: `${mockBaseUrl}/embed-a`,
                customApiKey: firstKey,
                embeddingModel: "bge-m3",
            });
            expect(createRes.status).toBe(200);
            const firstBody = createRes.body as Record<string, unknown>;
            expect(firstBody.hasCustomApiKey).toBe(true);
            expect("customApiKey" in firstBody).toBe(false);
            expect(JSON.stringify(firstBody)).not.toContain(firstKey);

            const [savedFirst] = await db
                .select()
                .from(knowledgeEngineTable)
                .where(eq(knowledgeEngineTable.id, 1));
            expect(savedFirst.customApiKey).toBeTruthy();
            expect(savedFirst.customApiKey).not.toBe(firstKey);
            expect(decrypt(savedFirst.customApiKey!)).toBe(firstKey);

            const sameUrlRes = await sendJson("/knowledge/engine", "PUT", {
                customBaseUrl: `${mockBaseUrl}/embed-a/`,
                embeddingModel: "bge-m3-v2",
            });
            expect(sameUrlRes.status).toBe(200);
            expect((sameUrlRes.body as Record<string, unknown>).hasCustomApiKey).toBe(true);

            const changedUrlRes = await sendJson("/knowledge/engine", "PUT", {
                customBaseUrl: `${mockBaseUrl}/embed-b`,
            });
            expect(changedUrlRes.status).toBe(200);
            expect((changedUrlRes.body as Record<string, unknown>).hasCustomApiKey).toBe(false);

            const [savedAfterChange] = await db
                .select()
                .from(knowledgeEngineTable)
                .where(eq(knowledgeEngineTable.id, 1));
            expect(savedAfterChange.customApiKey).toBeNull();
        });

        it("POST /knowledge/engine/test probes candidate config without leaking or forwarding saved key to a new URL", async () => {
            const secretKey = "sk-engine-probe-secret-222";
            await sendJson("/knowledge/engine", "PUT", {
                mode: "hybrid",
                connectionType: "custom",
                customBaseUrl: `${mockBaseUrl}/embed-a`,
                customApiKey: secretKey,
                embeddingModel: "bge-m3",
            });

            const sameRes = await sendJson("/knowledge/engine/test", "POST", {
                connectionType: "custom",
                customBaseUrl: `${mockBaseUrl}/embed-a/`,
                embeddingModel: "bge-m3",
            });
            expect(sameRes.status).toBe(200);
            expect(sameRes.body).toMatchObject({ ok: true, dimension: 3, error: null });
            expect(capturedRequestList[0]?.authorization).toBe(`Bearer ${secretKey}`);

            const newUrlRes = await sendJson("/knowledge/engine/test", "POST", {
                connectionType: "custom",
                customBaseUrl: `${mockBaseUrl}/embed-other`,
                embeddingModel: "bge-m3",
            });
            expect(newUrlRes.status).toBe(200);
            expect(newUrlRes.body).toMatchObject({ ok: true, dimension: 3, error: null });
            expect(capturedRequestList[1]?.authorization).not.toContain(secretKey);
        });

        it("POST /knowledge/engine/reindex returns HTTP 202 and PUT /knowledge/engine aborts active reindex when model changes", async () => {
            await seedInternalChunk();
            await sendJson("/knowledge/engine", "PUT", {
                mode: "hybrid",
                connectionType: "custom",
                customBaseUrl: `${mockBaseUrl}/embeddings-slow`,
                embeddingModel: "slow-embed",
            });

            const startedPromise = new Promise<void>((resolveStarted) => {
                slowEmbeddingStarted = resolveStarted;
            });

            const reindexRes = await sendJson("/knowledge/engine/reindex", "POST");
            expect(reindexRes.status).toBe(202);
            const reindexBody = reindexRes.body as Record<string, unknown>;
            expect(reindexBody.status).toBe("running");
            expect(reindexBody.started).toBe(true);
            expect(reindexBody.totalChunkCount).toBe(1);

            await startedPromise;

            const updateRes = await sendJson("/knowledge/engine", "PUT", {
                embeddingModel: "different-embed-model",
            });
            expect(updateRes.status).toBe(200);
            const updatedBody = updateRes.body as Record<string, unknown>;
            expect(updatedBody.reindexStatus).toBe("idle");
            expect(updatedBody.needsReindex).toBe(true);

            await Bun.sleep(50);
            expect(slowEmbeddingAbortSeen).toBe(true);
        });
    });

    describe("external rag knowledge source routes", () => {
        it("POST /knowledge/source creates external_rag source encrypting secret without returning raw secret", async () => {
            const rawSecret = "rag-secret-token-xyz";
            const res = await sendJson("/knowledge/source", "POST", {
                name: "Company RAG",
                description: "Internal vector service",
                sourceType: "external_rag",
                externalRagUrl: `${mockBaseUrl}/rag`,
                externalRagAuthType: "bearer",
                externalRagAuthSecret: rawSecret,
                externalRagTimeoutSecond: 12,
                externalRagExtraHeaderJson: JSON.stringify({ "X-Tenant": "acme" }),
            });
            expect(res.status).toBe(201);
            const body = res.body as Record<string, unknown>;
            expect(body.sourceType).toBe("external_rag");
            expect(body.hasExternalRagAuthSecret).toBe(true);
            expect("externalRagAuthSecret" in body).toBe(false);
            expect(JSON.stringify(body)).not.toContain(rawSecret);

            const [saved] = await db
                .select()
                .from(knowledgeSourceTable)
                .where(eq(knowledgeSourceTable.id, body.id as number));
            expect(saved.externalRagAuthSecret).toBeTruthy();
            expect(saved.externalRagAuthSecret).not.toBe(rawSecret);
            expect(decrypt(saved.externalRagAuthSecret!)).toBe(rawSecret);
        });

        it("PUT /knowledge/source/:id rejects URL change without new secret, preserves on same URL, and clears on authType none", async () => {
            const rawSecret = "rag-update-secret-123";
            const created = await sendJson("/knowledge/source", "POST", {
                name: "Update RAG",
                sourceType: "external_rag",
                externalRagUrl: `${mockBaseUrl}/rag-one`,
                externalRagAuthType: "bearer",
                externalRagAuthSecret: rawSecret,
            });
            expect(created.status).toBe(201);
            const sourceId = (created.body as Record<string, unknown>).id as number;

            const changedUrlRes = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                externalRagUrl: `${mockBaseUrl}/rag-two`,
            });
            expect(changedUrlRes.status).toBe(400);

            const sameUrlRes = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                name: "Update RAG Renamed",
                externalRagUrl: `${mockBaseUrl}/rag-one`,
            });
            expect(sameUrlRes.status).toBe(200);
            expect((sameUrlRes.body as Record<string, unknown>).hasExternalRagAuthSecret).toBe(true);
            const [afterSame] = await db
                .select()
                .from(knowledgeSourceTable)
                .where(eq(knowledgeSourceTable.id, sourceId));
            expect(decrypt(afterSame.externalRagAuthSecret!)).toBe(rawSecret);

            const clearAuthRes = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                externalRagAuthType: "none",
            });
            expect(clearAuthRes.status).toBe(200);
            expect((clearAuthRes.body as Record<string, unknown>).hasExternalRagAuthSecret).toBe(false);
            const [afterClear] = await db
                .select()
                .from(knowledgeSourceTable)
                .where(eq(knowledgeSourceTable.id, sourceId));
            expect(afterClear.externalRagAuthSecret).toBeNull();
        });

        it("POST /knowledge/source/:id/sync returns HTTP 400 for external_rag sources", async () => {
            const created = await sendJson("/knowledge/source", "POST", {
                name: "No Sync RAG",
                sourceType: "external_rag",
                externalRagUrl: `${mockBaseUrl}/rag`,
                externalRagAuthType: "none",
            });
            expect(created.status).toBe(201);
            const sourceId = (created.body as Record<string, unknown>).id as number;

            const syncRes = await sendJson(`/knowledge/source/${sourceId}/sync`, "POST");
            expect(syncRes.status).toBe(400);
            expect(String((syncRes.body as Record<string, unknown>).error)).toContain("test");
        });

        it("POST /knowledge/source/:id/test persists lastSyncStatus, lastSyncedAt, and lastSyncError", async () => {
            const rawSecret = "rag-header-secret-999";
            const created = await sendJson("/knowledge/source", "POST", {
                name: "Health RAG",
                sourceType: "external_rag",
                externalRagUrl: `${mockBaseUrl}/rag`,
                externalRagAuthType: "header",
                externalRagAuthHeaderName: "X-RAG-Key",
                externalRagAuthSecret: rawSecret,
            });
            expect(created.status).toBe(201);
            const sourceId = (created.body as Record<string, unknown>).id as number;

            const passRes = await sendJson(`/knowledge/source/${sourceId}/test`, "POST", {
                query: "token auth",
            });
            expect(passRes.status).toBe(200);
            const passBody = passRes.body as Record<string, unknown>;
            expect(passBody.ok).toBe(true);
            expect(passBody.resultCount).toBe(1);
            expect(capturedRequestList[0]?.customHeader).toBe(rawSecret);

            const [afterPass] = await db
                .select()
                .from(knowledgeSourceTable)
                .where(eq(knowledgeSourceTable.id, sourceId));
            expect(afterPass.lastSyncStatus).toBe("completed");
            expect(afterPass.lastSyncedAt).toBeTruthy();
            expect(afterPass.lastSyncError).toBeNull();

            ragResponseStatus = 502;
            ragResponsePayload = { error: `upstream failed with ${rawSecret}` };

            const failRes = await sendJson(`/knowledge/source/${sourceId}/test`, "POST");
            expect(failRes.status).toBe(200);
            const failBody = failRes.body as Record<string, unknown>;
            expect(failBody.ok).toBe(false);
            expect(JSON.stringify(failBody)).not.toContain(rawSecret);

            const [afterFail] = await db
                .select()
                .from(knowledgeSourceTable)
                .where(eq(knowledgeSourceTable.id, sourceId));
            expect(afterFail.lastSyncStatus).toBe("failed");
            expect(afterFail.lastSyncedAt).toBeTruthy();
            expect(afterFail.lastSyncError).toBeTruthy();
            expect(afterFail.lastSyncError!).not.toContain(rawSecret);
        });

        it("POST /knowledge/source/test with sourceId reuses secret only when normalized URL matches verbatim", async () => {
            const rawSecret = "rag-candidate-secret-456";
            const created = await sendJson("/knowledge/source", "POST", {
                name: "Candidate RAG",
                sourceType: "external_rag",
                externalRagUrl: `${mockBaseUrl}/rag-match`,
                externalRagAuthType: "bearer",
                externalRagAuthSecret: rawSecret,
            });
            expect(created.status).toBe(201);
            const sourceId = (created.body as Record<string, unknown>).id as number;

            const mismatchRes = await sendJson("/knowledge/source/test", "POST", {
                sourceId,
                externalRagUrl: `${mockBaseUrl}/rag-different`,
                externalRagAuthType: "bearer",
            });
            expect(mismatchRes.status).toBe(400);
            expect(capturedRequestList.length).toBe(0);

            const matchRes = await sendJson("/knowledge/source/test", "POST", {
                sourceId,
                externalRagUrl: `${mockBaseUrl}/rag-match`,
                externalRagAuthType: "bearer",
            });
            expect(matchRes.status).toBe(200);
            expect((matchRes.body as Record<string, unknown>).ok).toBe(true);
            expect(capturedRequestList[0]?.authorization).toBe(`Bearer ${rawSecret}`);

            const newSecretRes = await sendJson("/knowledge/source/test", "POST", {
                sourceId,
                externalRagUrl: `${mockBaseUrl}/rag-different`,
                externalRagAuthType: "bearer",
                externalRagAuthSecret: "brand-new-secret",
            });
            expect(newSecretRes.status).toBe(200);
            expect((newSecretRes.body as Record<string, unknown>).ok).toBe(true);
            expect(capturedRequestList[1]?.authorization).toBe("Bearer brand-new-secret");
        });

        it("rejects cross URL extra header inheritance on PUT /knowledge/source/:id and POST /knowledge/source/test", async () => {
            const rawSecret = "rag-extra-header-secret";
            const extraHeaderJson = JSON.stringify({ "X-Tenant": "acme" });
            const created = await sendJson("/knowledge/source", "POST", {
                name: "Tenant Header RAG",
                sourceType: "external_rag",
                externalRagUrl: `${mockBaseUrl}/rag-tenant-a`,
                externalRagAuthType: "bearer",
                externalRagAuthSecret: rawSecret,
                externalRagExtraHeaderJson: extraHeaderJson,
            });
            expect(created.status).toBe(201);
            const sourceId = (created.body as Record<string, unknown>).id as number;

            // PUT with URL change, authType none, and omitted extra headers must reject
            const putNoneRes = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                externalRagUrl: `${mockBaseUrl}/rag-tenant-b`,
                externalRagAuthType: "none",
            });
            expect(putNoneRes.status).toBe(400);

            // PUT with URL change, new bearer secret, and omitted extra headers must reject
            const putNewSecretRes = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                externalRagUrl: `${mockBaseUrl}/rag-tenant-b`,
                externalRagAuthType: "bearer",
                externalRagAuthSecret: "new-tenant-secret",
            });
            expect(putNewSecretRes.status).toBe(400);

            // POST /test with URL change and omitted extra headers must reject without sending request
            const testNoneRes = await sendJson("/knowledge/source/test", "POST", {
                sourceId,
                externalRagUrl: `${mockBaseUrl}/rag-tenant-b`,
                externalRagAuthType: "none",
            });
            expect(testNoneRes.status).toBe(400);
            expect(capturedRequestList.length).toBe(0);

            const testNewSecretRes = await sendJson("/knowledge/source/test", "POST", {
                sourceId,
                externalRagUrl: `${mockBaseUrl}/rag-tenant-b`,
                externalRagAuthType: "bearer",
                externalRagAuthSecret: "new-tenant-secret",
            });
            expect(testNewSecretRes.status).toBe(400);
            expect(capturedRequestList.length).toBe(0);

            // Explicit null clears extra headers cleanly on URL change
            const testClearRes = await sendJson("/knowledge/source/test", "POST", {
                sourceId,
                externalRagUrl: `${mockBaseUrl}/rag-tenant-b`,
                externalRagAuthType: "none",
                externalRagExtraHeaderJson: null,
            });
            expect(testClearRes.status).toBe(200);
            expect((testClearRes.body as Record<string, unknown>).ok).toBe(true);

            // Same URL preserves stored extra headers when omitted
            const putSameUrlRes = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                name: "Tenant Header RAG Renamed",
                externalRagUrl: `${mockBaseUrl}/rag-tenant-a`,
            });
            expect(putSameUrlRes.status).toBe(200);
            expect((putSameUrlRes.body as Record<string, unknown>).externalRagExtraHeaderJson).toBe(extraHeaderJson);

            // Explicit null allows PUT URL change without forwarding old extra headers
            const putClearRes = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                externalRagUrl: `${mockBaseUrl}/rag-tenant-b`,
                externalRagAuthType: "none",
                externalRagExtraHeaderJson: null,
            });
            expect(putClearRes.status).toBe(200);
            expect((putClearRes.body as Record<string, unknown>).externalRagExtraHeaderJson).toBeNull();
        });

        it("requires auth secret again when authType or authHeaderName changes on the same URL", async () => {
            const rawSecret = "rag-binding-secret-777";
            const created = await sendJson("/knowledge/source", "POST", {
                name: "Binding RAG",
                sourceType: "external_rag",
                externalRagUrl: `${mockBaseUrl}/rag-binding`,
                externalRagAuthType: "bearer",
                externalRagAuthSecret: rawSecret,
            });
            expect(created.status).toBe(201);
            const sourceId = (created.body as Record<string, unknown>).id as number;

            // Switching bearer to header on same URL without secret must reject on PUT and test
            const putBearerToHeader = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                externalRagAuthType: "header",
                externalRagAuthHeaderName: "X-RAG-Key",
            });
            expect(putBearerToHeader.status).toBe(400);

            const testBearerToHeader = await sendJson("/knowledge/source/test", "POST", {
                sourceId,
                externalRagUrl: `${mockBaseUrl}/rag-binding`,
                externalRagAuthType: "header",
                externalRagAuthHeaderName: "X-RAG-Key",
            });
            expect(testBearerToHeader.status).toBe(400);
            expect(capturedRequestList.length).toBe(0);

            // Providing new secret allows switching to header auth
            const switchToHeader = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                externalRagAuthType: "header",
                externalRagAuthHeaderName: "X-RAG-Key",
                externalRagAuthSecret: rawSecret,
            });
            expect(switchToHeader.status).toBe(200);

            // Changing header name on same URL without secret must reject on PUT and test
            const putHeaderNameChange = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                externalRagAuthHeaderName: "X-Other-Key",
            });
            expect(putHeaderNameChange.status).toBe(400);

            const testHeaderNameChange = await sendJson("/knowledge/source/test", "POST", {
                sourceId,
                externalRagUrl: `${mockBaseUrl}/rag-binding`,
                externalRagAuthType: "header",
                externalRagAuthHeaderName: "X-Other-Key",
            });
            expect(testHeaderNameChange.status).toBe(400);
            expect(capturedRequestList.length).toBe(0);

            // Switching header to bearer on same URL without secret must reject on PUT and test
            const putHeaderToBearer = await sendJson(`/knowledge/source/${sourceId}`, "PUT", {
                externalRagAuthType: "bearer",
            });
            expect(putHeaderToBearer.status).toBe(400);

            const testHeaderToBearer = await sendJson("/knowledge/source/test", "POST", {
                sourceId,
                externalRagUrl: `${mockBaseUrl}/rag-binding`,
                externalRagAuthType: "bearer",
            });
            expect(testHeaderToBearer.status).toBe(400);
            expect(capturedRequestList.length).toBe(0);

            // Case insensitive matching header name on same URL inherits secret
            const testSameHeaderCase = await sendJson("/knowledge/source/test", "POST", {
                sourceId,
                externalRagUrl: `${mockBaseUrl}/rag-binding`,
                externalRagAuthType: "header",
                externalRagAuthHeaderName: "x-rag-key",
            });
            expect(testSameHeaderCase.status).toBe(200);
            expect((testSameHeaderCase.body as Record<string, unknown>).ok).toBe(true);
            expect(capturedRequestList[0]?.customHeader).toBe(rawSecret);
        });
    });
}
