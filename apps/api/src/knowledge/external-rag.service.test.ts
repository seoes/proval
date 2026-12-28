import { beforeAll, describe, expect, it } from "bun:test";
import type { KnowledgeSource } from "@proval/db/schema";
import { encrypt } from "../util/encrypt.js";
import {
    parseExtraHeaderJson,
    queryExternalRagSource,
    redactSecretFromMessage,
    testExternalRagConfig,
    validateExternalRagUrl,
    type ExternalRagEndpointConfig,
} from "./external-rag.service.js";

function createFetchStub(
    handler: (input: RequestInfo | URL, init?: RequestInit | BunFetchRequestInit) => Promise<Response>,
): typeof fetch {
    return Object.assign(handler, {
        preconnect: async () => undefined,
    }) as typeof fetch;
}

function createExternalRagSource(override: Partial<KnowledgeSource> = {}): KnowledgeSource {
    const now = new Date();
    return {
        id: 7,
        name: "Company RAG",
        description: null,
        sourceType: "external_rag",
        enabled: true,
        isGlobalDefault: true,
        enabledForPrReview: true,
        enabledForIssueOpen: false,
        enabledForReply: false,
        provider: null,
        gitProviderAccessId: null,
        githubInstallationId: null,
        externalRepositoryId: null,
        repositoryPath: null,
        branch: "main",
        localPath: null,
        externalRagUrl: "http://rag.internal:8080/v1/search",
        externalRagAuthType: "bearer",
        externalRagAuthHeaderName: null,
        externalRagAuthSecret: null,
        externalRagTimeoutSecond: 15,
        externalRagExtraHeaderJson: null,
        includePathList: ["."],
        excludePathList: [".git"],
        extensionList: [".md"],
        maxNoteCharacterCount: 12000,
        maxSearchResultCount: 8,
        syncIntervalMinute: 30,
        lastSyncedAt: null,
        lastSyncSha: null,
        lastSyncStatus: "idle",
        lastSyncError: null,
        noteCount: 0,
        createdAt: now,
        updatedAt: now,
        ...override,
    };
}

function createEndpointConfig(override: Partial<ExternalRagEndpointConfig> = {}): ExternalRagEndpointConfig {
    return {
        sourceId: 7,
        sourceName: "Company RAG",
        url: "http://rag.internal:8080/v1/search",
        authType: "none",
        authHeaderName: null,
        authSecretPlain: null,
        timeoutSecond: 15,
        extraHeaderMap: {},
        maxNoteCharacterCount: 12000,
        ...override,
    };
}

beforeAll(() => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
});

describe("external rag service", () => {
    it("sends standard Signet POST JSON payload with bearer, custom header, and extra headers and parses results or resultList with fallbacks", async () => {
        const bearerSecret = "bearer-secret-xyz";
        const capturedRequestList: Array<{
            url: string;
            method: string | undefined;
            redirect: RequestRedirect | undefined;
            headers: Headers;
            body: Record<string, unknown>;
        }> = [];

        const bearerFetch = createFetchStub(async (input, init) => {
            capturedRequestList.push({
                url: String(input),
                method: init?.method,
                redirect: init?.redirect,
                headers: new Headers(init?.headers),
                body: JSON.parse(String(init?.body)) as Record<string, unknown>,
            });
            return new Response(
                JSON.stringify({
                    results: [
                        {
                            title: "Auth Contract",
                            path: "docs/auth.md",
                            headingPath: "Integration Token",
                            content: "  Exact contract details for Signet tokens and rotation policies.  ",
                            score: 0.91,
                            url: "https://wiki.company.com/auth",
                        },
                        {
                            content: "Fallback uses url for path and path for title",
                            url: "https://wiki.company.com/runbook",
                        },
                        {
                            title: "Only Title",
                            content: "Fallback uses title for path",
                        },
                        {
                            content: "Fallback uses external when path url and title are missing",
                        },
                    ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        const bearerSource = createExternalRagSource({
            externalRagAuthType: "bearer",
            externalRagAuthSecret: encrypt(bearerSecret),
            externalRagExtraHeaderJson: JSON.stringify({ "X-Tenant": "acme", "X-Env": "prod" }),
            maxNoteCharacterCount: 25,
        });

        const bearerResultList = await queryExternalRagSource(bearerSource, "integration token", {
            limit: 6,
            repositoryPath: "org/repo",
            workflow: "pr_review",
            fetchImpl: bearerFetch,
        });

        expect(capturedRequestList).toHaveLength(1);
        const firstRequest = capturedRequestList[0];
        expect(firstRequest.url).toBe("http://rag.internal:8080/v1/search");
        expect(firstRequest.method).toBe("POST");
        expect(firstRequest.redirect).toBe("error");
        expect(firstRequest.headers.get("content-type")).toBe("application/json");
        expect(firstRequest.headers.get("user-agent")).toBe("Signet");
        expect(firstRequest.headers.get("authorization")).toBe(`Bearer ${bearerSecret}`);
        expect(firstRequest.headers.get("x-tenant")).toBe("acme");
        expect(firstRequest.headers.get("x-env")).toBe("prod");
        expect(firstRequest.body).toEqual({
            query: "integration token",
            limit: 6,
            sourceName: "Company RAG",
            context: {
                repositoryPath: "org/repo",
                workflow: "pr_review",
            },
        });

        expect(bearerResultList).toHaveLength(4);
        expect(bearerResultList[0]).toMatchObject({
            chunkId: null,
            noteId: null,
            sourceId: 7,
            sourceName: "Company RAG",
            sourceType: "external_rag",
            path: "docs/auth.md",
            title: "Auth Contract",
            headingPath: "Integration Token",
            content: "Exact contract details fo",
            score: 0.91,
            matchType: "external",
            linkList: [],
            url: "https://wiki.company.com/auth",
        });
        expect(bearerResultList[0].content.length).toBe(25);
        expect(bearerResultList[1].path).toBe("https://wiki.company.com/runbook");
        expect(bearerResultList[1].title).toBe("https://wiki.company.com/runbook");
        expect(bearerResultList[2].path).toBe("Only Title");
        expect(bearerResultList[2].title).toBe("Only Title");
        expect(bearerResultList[3].path).toBe("external");
        expect(bearerResultList[3].title).toBe("external");

        const headerSecret = "custom-api-key-999";
        const capturedHeader: { current: { headers: Headers; body: Record<string, unknown> } | null } = {
            current: null,
        };
        const customHeaderFetch = createFetchStub(async (_input, init) => {
            capturedHeader.current = {
                headers: new Headers(init?.headers),
                body: JSON.parse(String(init?.body)) as Record<string, unknown>,
            };
            return new Response(
                JSON.stringify({
                    resultList: [
                        {
                            title: "Custom Header Result",
                            content: "Returned via resultList key",
                            url: "javascript:alert(1)",
                        },
                    ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        });

        const headerSource = createExternalRagSource({
            name: "Internal Wiki",
            externalRagAuthType: "header",
            externalRagAuthHeaderName: "X-API-Key",
            externalRagAuthSecret: encrypt(headerSecret),
            externalRagExtraHeaderJson: JSON.stringify({ "X-Workspace": "eng" }),
            maxNoteCharacterCount: 200,
        });

        const headerResultList = await queryExternalRagSource(headerSource, "wiki policy", {
            repositoryPath: "org/service",
            workflow: "reply",
            fetchImpl: customHeaderFetch,
        });

        expect(capturedHeader.current).not.toBeNull();
        expect(capturedHeader.current!.headers.get("user-agent")).toBe("Signet");
        expect(capturedHeader.current!.headers.get("x-api-key")).toBe(headerSecret);
        expect(capturedHeader.current!.headers.get("authorization")).toBeNull();
        expect(capturedHeader.current!.headers.get("x-workspace")).toBe("eng");
        expect(capturedHeader.current!.body).toEqual({
            query: "wiki policy",
            limit: 8,
            sourceName: "Internal Wiki",
            context: {
                repositoryPath: "org/service",
                workflow: "reply",
            },
        });
        expect(headerResultList).toHaveLength(1);
        expect(headerResultList[0].content).toBe("Returned via resultList key");
        expect(headerResultList[0].url).toBeNull();
    });

    it("testExternalRagConfig sends connectivity_test probe with limit 1 and accepts HTTP 200 with empty results array as ok true", async () => {
        const captured: {
            body: Record<string, unknown> | null;
            headers: Headers | null;
            redirect: RequestRedirect | undefined;
        } = {
            body: null,
            headers: null,
            redirect: undefined,
        };

        const mockFetch = createFetchStub(async (_input, init) => {
            captured.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
            captured.headers = new Headers(init?.headers);
            captured.redirect = init?.redirect;
            return new Response(JSON.stringify({ results: [] }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        });

        const config = createEndpointConfig({
            url: "https://rag.company.internal/search",
            authType: "bearer",
            authSecretPlain: "probe-secret-token",
            extraHeaderMap: { "X-Team": "platform" },
        });

        const result = await testExternalRagConfig(config, { fetchImpl: mockFetch });

        expect(result.ok).toBe(true);
        expect(result.resultCount).toBe(0);
        expect(result.sampleList).toEqual([]);
        expect(result.error).toBeNull();
        expect(result.latencyMs).toBeGreaterThanOrEqual(0);
        expect(captured.redirect).toBe("error");
        expect(captured.headers!.get("user-agent")).toBe("Signet");
        expect(captured.headers!.get("authorization")).toBe("Bearer probe-secret-token");
        expect(captured.headers!.get("x-team")).toBe("platform");
        expect(captured.body).toEqual({
            query: "Signet connectivity test",
            limit: 1,
            sourceName: "Company RAG",
            context: {
                workflow: "connectivity_test",
            },
        });
    });

    it("rejects non HTTP protocols, HTTP redirects, oversized bodies over 2 MiB, and malformed JSON while redacting auth secrets from error messages", async () => {
        const secret = "super-sensitive-token-42";

        expect(() => validateExternalRagUrl("file:///etc/passwd")).toThrow();
        expect(() => validateExternalRagUrl("ftp://rag.internal/search")).toThrow();
        expect(() => validateExternalRagUrl("javascript:alert(1)")).toThrow();
        expect(validateExternalRagUrl("http://192.168.1.20:8080/search")).toBe("http://192.168.1.20:8080/search");
        expect(validateExternalRagUrl("http://rag-service:9000/api/query")).toBe("http://rag-service:9000/api/query");

        const nonHttpResult = await testExternalRagConfig(
            createEndpointConfig({
                url: "file:///etc/passwd",
                authType: "bearer",
                authSecretPlain: secret,
            }),
            {
                fetchImpl: createFetchStub(async () => {
                    throw new Error("should not call fetch");
                }),
            },
        );
        expect(nonHttpResult.ok).toBe(false);
        expect(nonHttpResult.error).not.toContain(secret);

        const redirectResult = await testExternalRagConfig(
            createEndpointConfig({
                authType: "bearer",
                authSecretPlain: secret,
            }),
            {
                fetchImpl: createFetchStub(async (_input, init) => {
                    expect(init?.redirect).toBe("error");
                    return new Response(null, {
                        status: 302,
                        headers: { Location: `https://evil.example/steal?token=${secret}` },
                    });
                }),
            },
        );
        expect(redirectResult.ok).toBe(false);
        expect(redirectResult.error).not.toContain(secret);

        const redirectThrowResult = await testExternalRagConfig(
            createEndpointConfig({
                authType: "bearer",
                authSecretPlain: secret,
            }),
            {
                fetchImpl: createFetchStub(async () => {
                    throw new TypeError(`redirect mode is set to error for Bearer ${secret}`);
                }),
            },
        );
        expect(redirectThrowResult.ok).toBe(false);
        expect(redirectThrowResult.error).not.toContain(secret);

        const oversizedChunk = new Uint8Array(1024 * 1024 + 16);
        oversizedChunk.fill(97);
        const oversizedStream = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(oversizedChunk);
                controller.enqueue(oversizedChunk);
                controller.close();
            },
        });
        const oversizedResult = await testExternalRagConfig(
            createEndpointConfig({
                authType: "bearer",
                authSecretPlain: secret,
            }),
            {
                fetchImpl: createFetchStub(
                    async () =>
                        new Response(oversizedStream, {
                            status: 200,
                            headers: { "Content-Type": "application/json" },
                        }),
                ),
            },
        );
        expect(oversizedResult.ok).toBe(false);
        expect(oversizedResult.error).not.toContain(secret);
        expect(oversizedResult.error?.toLowerCase()).toContain("2 mib");

        const malformedJsonResult = await testExternalRagConfig(
            createEndpointConfig({
                authType: "bearer",
                authSecretPlain: secret,
            }),
            {
                fetchImpl: createFetchStub(
                    async () =>
                        new Response(`{not-json-${secret}`, {
                            status: 200,
                            headers: { "Content-Type": "application/json" },
                        }),
                ),
            },
        );
        expect(malformedJsonResult.ok).toBe(false);
        expect(malformedJsonResult.error).not.toContain(secret);

        const invalidSchemaResult = await testExternalRagConfig(
            createEndpointConfig({
                authType: "bearer",
                authSecretPlain: secret,
            }),
            {
                fetchImpl: createFetchStub(
                    async () =>
                        new Response(JSON.stringify({ results: [{ title: "Missing content" }] }), {
                            status: 200,
                            headers: { "Content-Type": "application/json" },
                        }),
                ),
            },
        );
        expect(invalidSchemaResult.ok).toBe(false);
        expect(invalidSchemaResult.error).not.toContain(secret);

        expect(redactSecretFromMessage(`Failed with ${secret} and Bearer other-token`, secret)).not.toContain(secret);
        expect(redactSecretFromMessage(`Failed with ${secret} and Bearer other-token`, secret)).not.toContain(
            "other-token",
        );
    });

    it("queryExternalRagSource catches runtime network or HTTP 500 errors and returns empty array without throwing", async () => {
        const secret = "runtime-secret-777";
        const source = createExternalRagSource({
            externalRagAuthType: "bearer",
            externalRagAuthSecret: encrypt(secret),
        });

        const networkResultList = await queryExternalRagSource(source, "auth policy", {
            fetchImpl: createFetchStub(async () => {
                throw new Error(`ECONNREFUSED using Bearer ${secret}`);
            }),
        });
        expect(networkResultList).toEqual([]);

        const serverErrorResultList = await queryExternalRagSource(source, "auth policy", {
            fetchImpl: createFetchStub(
                async () =>
                    new Response(`Internal error echoing ${secret}`, {
                        status: 500,
                        statusText: "Internal Server Error",
                    }),
            ),
        });
        expect(serverErrorResultList).toEqual([]);

        const badExtraHeaderSource = createExternalRagSource({
            externalRagExtraHeaderJson: "{not valid json",
        });
        const badHeaderResultList = await queryExternalRagSource(badExtraHeaderSource, "auth policy", {
            fetchImpl: createFetchStub(async () => {
                throw new Error("should not call fetch");
            }),
        });
        expect(badHeaderResultList).toEqual([]);
    });

    it("parses valid extra headers and rejects invalid json or reserved header names", () => {
        expect(parseExtraHeaderJson(null)).toEqual({});
        expect(parseExtraHeaderJson("   ")).toEqual({});
        expect(parseExtraHeaderJson(JSON.stringify({ "X-Tenant": "acme", Accept: "application/json" }))).toEqual({
            "X-Tenant": "acme",
            Accept: "application/json",
        });
        expect(() => parseExtraHeaderJson("{bad")).toThrow();
        expect(() => parseExtraHeaderJson("[]")).toThrow();
        expect(() => parseExtraHeaderJson(JSON.stringify({ "X-Num": 42 }))).toThrow();
        expect(() => parseExtraHeaderJson(JSON.stringify({ Authorization: "Bearer nope" }))).toThrow();
        expect(() => parseExtraHeaderJson(JSON.stringify({ "X-Bad": "line1\r\nline2" }))).toThrow();
    });
});
