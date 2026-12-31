import { describe, expect, spyOn, test } from "bun:test";
import type { AuthMeResponse } from "@proval/types";
import { runAuthCommand } from "./auth.js";
import { UsageError } from "./shared.js";

const env = {
    PROVAL_API_URL: "https://proval.example",
    PROVAL_API_TOKEN: "test-token",
    XDG_CONFIG_HOME: "/nonexistent/proval-cli-auth-test",
};

const authMeResponse: AuthMeResponse = {
    user: {
        id: "user-1",
        email: "user@example.com",
        role: "admin",
        lastActiveAt: new Date("2026-01-01T00:00:00.000Z"),
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        hasPassword: true,
        hasOidc: false,
    },
    isAuthEnabled: true,
    isRegistrationEnabled: false,
    isSetupRequired: false,
    isSsoConfigured: false,
    isSsoRequired: false,
};

describe("runAuthCommand whoami", () => {
    test.each(["table", "json", "agent"] as const)("prints /auth/me in %s mode", async (mode) => {
        const seenList: Array<{ url: string; authorization: string | undefined }> = [];
        const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
            input: string | URL | Request,
            init?: RequestInit,
        ) => {
            const headers = init?.headers as Record<string, string>;
            seenList.push({ url: String(input), authorization: headers.Authorization });
            return new Response(JSON.stringify(authMeResponse), { status: 200 });
        }) as unknown as typeof fetch);
        const outputList: string[] = [];
        try {
            await runAuthCommand({
                mode,
                flagMap: {},
                argumentList: ["whoami"],
                write: (line) => outputList.push(line),
                env,
            });
        } finally {
            fetchSpy.mockRestore();
        }
        expect(seenList).toEqual([{ url: "https://proval.example/api/auth/me", authorization: "Bearer test-token" }]);
        if (mode === "table") {
            expect(outputList.join("\n")).toContain("user@example.com");
        } else {
            const expectedUser = {
                id: "user-1",
                email: "user@example.com",
                role: "admin",
                lastActiveAt: "2026-01-01T00:00:00.000Z",
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
                hasPassword: true,
                hasOidc: false,
            };
            expect(JSON.parse(outputList.join("\n"))).toEqual({ ...authMeResponse, user: expectedUser });
        }
    });

    test("shows user null without failing", async () => {
        const response: AuthMeResponse = { ...authMeResponse, user: null };
        const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
            (async () => new Response(JSON.stringify(response), { status: 200 })) as unknown as typeof fetch,
        );
        const outputList: string[] = [];
        try {
            await runAuthCommand({
                mode: "json",
                flagMap: {},
                argumentList: ["whoami"],
                write: (line) => outputList.push(line),
                env,
            });
        } finally {
            fetchSpy.mockRestore();
        }
        expect(JSON.parse(outputList.join("\n")).user).toBeNull();
    });

    test("requires credentials", async () => {
        const fetchSpy = spyOn(globalThis, "fetch");
        try {
            await expect(
                runAuthCommand({
                    mode: "json",
                    flagMap: {},
                    argumentList: ["whoami"],
                    write: () => {},
                    env: { XDG_CONFIG_HOME: "/nonexistent/proval-cli-auth-test" },
                }),
            ).rejects.toThrow(UsageError);
        } finally {
            fetchSpy.mockRestore();
        }
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});
