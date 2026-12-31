import { afterAll, describe, expect, it } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (process.env.PROVAL_OIDC_TEST_CHILD !== "1") {
    it("passes OIDC auth checks in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_OIDC_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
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
    const {
        default: db,
        migrate,
        apiTokenTable,
        instanceSettingTable,
        userTable,
        sessionTable,
        eq,
    } = await import("@proval/db");
    const { authService } = await import("./auth.service.js");
    const { oidcService, sanitizeNextPath } = await import("./oidc.service.js");
    const { apiRouter } = await import("../routes.js");

    // Migrate to the state before OIDC with a real user and session, then apply the OIDC migration (0067).
    const migrationPath = resolve(import.meta.dir, "../../../../../packages/db/src/migration");
    const previousPath = mkdtempSync(join(tmpdir(), "proval-oidc-"));
    cpSync(migrationPath, previousPath, { recursive: true });
    const journalPath = join(previousPath, "meta/_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8"));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 67);
    writeFileSync(journalPath, JSON.stringify(journal));
    migrate(db, { migrationsFolder: previousPath });
    rmSync(previousPath, { recursive: true, force: true });
    db.$client.run(
        "INSERT INTO user (id, email, password_hash, role) VALUES ('admin-id', 'admin@example.com', ?, 'admin')",
        [await Bun.password.hash("password123")],
    );
    db.$client.run(
        "INSERT INTO session (token, user_id, expires_at) VALUES ('legacy-session', 'admin-id', 4102444800)",
    );
    db.$client.run("PRAGMA foreign_keys = OFF");
    migrate(db, { migrationsFolder: migrationPath });
    db.$client.run("PRAGMA foreign_keys = ON");

    const issuer = "https://old-idp.example";
    const app = new Hono().route("/api", apiRouter);
    const memberIdentity = { issuer, subject: "sub-member", email: " Member@Example.com ", isEmailVerified: true };

    await authService.getOrCreateInstanceSetting();
    const updateSetting = (value: Partial<typeof instanceSettingTable.$inferInsert>) =>
        db.update(instanceSettingTable).set(value).where(eq(instanceSettingTable.id, 1));
    const findUser = async (id: string) => (await db.select().from(userTable).where(eq(userTable.id, id)))[0];
    const request = (path: string, session: string, init?: RequestInit) =>
        app.request(path, { ...init, headers: { Cookie: `proval_session=${session}`, ...init?.headers } });
    const sendJson = (method: string, path: string, body: unknown, session = "") =>
        request(path, session, {
            method,
            body: JSON.stringify(body),
            headers: { "Content-Type": "application/json" },
        });
    const memberLogin = { email: "member@example.com", password: "password123" };

    // A minimal identity provider, so sign in runs through real discovery, code exchange and signature checks.
    const key = await crypto.subtle.generateKey(
        { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
        true,
        ["sign", "verify"],
    );
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    let claims: Record<string, unknown> = {};
    const provider = Bun.serve({
        port: 0,
        async fetch(req) {
            const origin = new URL(req.url).origin;
            const path = new URL(req.url).pathname;
            if (path === "/.well-known/openid-configuration") {
                return Response.json({
                    issuer: origin,
                    authorization_endpoint: `${origin}/authorize`,
                    token_endpoint: `${origin}/token`,
                    jwks_uri: `${origin}/jwks`,
                    id_token_signing_alg_values_supported: ["RS256"],
                    code_challenge_methods_supported: ["S256"],
                });
            }
            if (path === "/jwks") {
                const jwk = await crypto.subtle.exportKey("jwk", key.publicKey);
                return Response.json({ keys: [{ ...jwk, kid: "test", use: "sig", alg: "RS256" }] });
            }
            const now = Math.floor(Date.now() / 1000);
            const content = `${encode({ alg: "RS256", kid: "test" })}.${encode({ iss: origin, aud: "proval", iat: now, exp: now + 60, ...claims })}`;
            const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, Buffer.from(content));
            return Response.json({
                access_token: "access",
                token_type: "bearer",
                id_token: `${content}.${Buffer.from(signature).toString("base64url")}`,
            });
        },
    });
    afterAll(() => provider.stop(true));
    const providerIssuer = provider.url.origin;
    const draft = { oidcIssuer: providerIssuer, oidcClientId: "proval", oidcClientSecret: "secret" };

    const readCookie = (response: Response, name: string) =>
        response.headers
            .getSetCookie()
            .find((cookie) => cookie.startsWith(`${name}=`))
            ?.split(";")[0] ?? "";
    /** Plays the browser part between the start response and the callback. */
    const finishSignIn = (start: Response, url: string, identity: Record<string, unknown>, session = "") => {
        const query = new URL(url).searchParams;
        claims = { nonce: query.get("nonce"), ...identity };
        return app.request(`/api/auth/oidc/callback?code=abc&state=${query.get("state")}`, {
            headers: { Cookie: `${readCookie(start, "proval_oidc_state")}; proval_session=${session}` },
        });
    };

    await updateSetting({ authEnabled: true });
    db.$client.run(
        "INSERT INTO user (id, email, password_hash, role) VALUES ('member-id', 'member@example.com', ?, 'user')",
        [await Bun.password.hash("password123")],
    );
    db.$client.run(
        "INSERT INTO session (token, user_id, expires_at) VALUES ('member-session', 'member-id', 4102444800)",
    );

    describe("OIDC migration", () => {
        it("keeps existing users, their sessions and password sign in", async () => {
            const admin = await findUser("admin-id");
            expect(admin.passwordHash).toBeString();
            expect(admin.oidcSubject).toBeNull();
            expect((await db.select().from(sessionTable)).length).toBeGreaterThanOrEqual(1);
            expect((await authService.getOrCreateInstanceSetting()).ssoRequired).toBe(false);
        });
    });

    describe("sanitizeNextPath", () => {
        it("keeps internal paths", () => {
            expect(sanitizeNextPath("/repository/1?tab=review#top")).toBe("/repository/1?tab=review#top");
            expect(sanitizeNextPath("/")).toBe("/");
        });

        it("rejects absolute, protocol relative and malformed targets", () => {
            for (const next of [
                "https://evil.example",
                "//evil.example",
                "/\\evil.example",
                "/\t/evil.example",
                "javascript:alert(1)",
                "repository",
                "",
                null,
                undefined,
            ]) {
                expect(sanitizeNextPath(next)).toBe("/");
            }
        });

        it("never resolves to another origin, including encoded slashes", () => {
            const origin = "http://proval.test";
            for (const next of [
                "/%2f%2fevil.example",
                "/%5c%5cevil.example",
                "/%09/evil.example",
                "/.//evil.example",
            ]) {
                expect(new URL(sanitizeNextPath(next), origin).origin).toBe(origin);
            }
        });
    });

    describe("matching an SSO identity to a user", () => {
        it("requires a verified email", async () => {
            await expect(oidcService.findOrCreateOidcUser({ ...memberIdentity, email: "" })).rejects.toThrow(
                "oidc_email_required",
            );
            await expect(
                oidcService.findOrCreateOidcUser({ ...memberIdentity, isEmailVerified: false }),
            ).rejects.toThrow("oidc_email_unverified");
        });

        it("never matches an admin by email", async () => {
            await expect(
                oidcService.findOrCreateOidcUser({ ...memberIdentity, email: "admin@example.com" }),
            ).rejects.toThrow("oidc_admin_link_required");
            expect((await findUser("admin-id")).oidcSubject).toBeNull();
        });

        it("matches a user by verified email and drops the credentials they held before", async () => {
            await db.insert(apiTokenTable).values({
                name: "old",
                tokenHash: "hash",
                tokenPrefix: "prv_",
                userId: "member-id",
            });
            const user = await oidcService.findOrCreateOidcUser(memberIdentity);
            expect(user.id).toBe("member-id");
            expect(user.passwordHash).toBeNull();
            expect(await db.select().from(sessionTable).where(eq(sessionTable.userId, "member-id"))).toEqual([]);
            expect(await db.select().from(apiTokenTable)).toEqual([]);
        });

        it("finds a connected user by subject even after the email changes", async () => {
            const user = await oidcService.findOrCreateOidcUser({ ...memberIdentity, email: "renamed@example.com" });
            expect(user.id).toBe("member-id");
        });

        it("creates a plain user only while new users are allowed", async () => {
            const identity = { ...memberIdentity, subject: "sub-new", email: "new@example.com" };
            await expect(oidcService.findOrCreateOidcUser(identity)).rejects.toThrow("oidc_not_registered");
            await updateSetting({ ssoRegistrationEnabled: true });
            const user = await oidcService.findOrCreateOidcUser(identity);
            expect(user.role).toBe("user");
            expect(user.passwordHash).toBeNull();
            await updateSetting({ ssoRegistrationEnabled: false });
        });
    });

    describe("set password", () => {
        it("works once for a user without a password", async () => {
            await oidcService.setPassword("member-id", memberLogin.password);
            expect((await sendJson("POST", "/api/auth/login", memberLogin)).status).toBe(200);
            await expect(oidcService.setPassword("member-id", "another12")).rejects.toThrow("Password is already set");
        });
    });

    describe("sign in through a provider", () => {
        it("lets only an admin configure SSO and validates the draft", async () => {
            await db
                .insert(sessionTable)
                .values({ token: "member-session", userId: "member-id", expiresAt: new Date(4102444800000) });
            expect((await sendJson("POST", "/api/settings/sso", draft, "member-session")).status).toBe(403);
            const invalid = { ...draft, oidcIssuer: "ftp://idp.example" };
            expect((await sendJson("POST", "/api/settings/sso", invalid, "legacy-session")).status).toBe(400);
            const start = await app.request("/api/auth/oidc/start");
            expect(start.headers.get("Location")).toBe("/login?error=oidc_unavailable");
        });

        it("saves the setting only after the admin signs in with it", async () => {
            const start = await sendJson("POST", "/api/settings/sso", draft, "legacy-session");
            expect(start.status).toBe(200);
            const { url } = await start.json();
            const identity = { sub: "idp-admin", email: "someone@example.com" };

            const failed = await finishSignIn(start, url, { ...identity, nonce: "wrong" }, "legacy-session");
            expect(failed.headers.get("Location")).toBe("/settings/sso?error=oidc_failed");
            const stolen = await finishSignIn(start, url, identity, "member-session");
            expect(stolen.headers.get("Location")).toBe("/settings/sso?error=oidc_invalid_state");
            expect((await authService.getOrCreateInstanceSetting()).oidcIssuer).toBeNull();

            const done = await finishSignIn(start, url, identity, "legacy-session");
            expect(done.headers.get("Location")).toBe("/settings");
            const setting = await authService.getOrCreateInstanceSetting();
            expect(setting.oidcIssuer).toBe(providerIssuer);
            expect(setting.oidcClientSecret).not.toBe("secret");
            const admin = await findUser("admin-id");
            expect(admin.oidcSubject).toBe("idp-admin");
            expect(admin.passwordHash).toBeString();
            // The member was connected to the previous provider.
            expect((await findUser("member-id")).oidcSubject).toBeNull();
        });

        it("connects a signed in user and keeps the password", async () => {
            const start = await request("/api/auth/oidc/start", "member-session");
            const url = start.headers.get("Location")!;
            const taken = await finishSignIn(start, url, { sub: "idp-admin" }, "member-session");
            expect(taken.headers.get("Location")).toBe("/settings?error=oidc_account_conflict");
            const done = await finishSignIn(start, url, { sub: "idp-member" }, "member-session");
            expect(done.headers.get("Location")).toBe("/settings");
            const member = await findUser("member-id");
            expect(member.oidcSubject).toBe("idp-member");
            expect(member.passwordHash).toBeString();
        });

        it("signs a connected user in", async () => {
            const start = await app.request("/api/auth/oidc/start?next=/activity");
            const done = await finishSignIn(start, start.headers.get("Location")!, { sub: "idp-member" });
            expect(done.headers.get("Location")).toBe("/activity");
            const session = readCookie(done, "proval_session").split("=")[1];
            const me = await (await request("/api/auth/me", session)).json();
            expect(me.user.id).toBe("member-id");
            expect(me.user).not.toHaveProperty("passwordHash");
            expect(me.user).not.toHaveProperty("oidcSubject");
        });

        it("rejects a forged state cookie", async () => {
            const response = await app.request("/api/auth/oidc/callback?code=abc&state=xyz", {
                headers: { Cookie: "proval_oidc_state=forged" },
            });
            expect(response.headers.get("Location")).toBe("/login?error=oidc_invalid_state");
        });
    });

    describe("Require SSO", () => {
        const option = { isSsoRequired: true, isSsoRegistrationEnabled: false };
        let recoveryKey = "";

        it("needs a recovery key and signs everyone else out", async () => {
            expect((await sendJson("PUT", "/api/settings/sso", option, "legacy-session")).status).toBe(409);
            const created = await sendJson("POST", "/api/settings/recovery-key", {}, "legacy-session");
            recoveryKey = (await created.json()).recoveryKey;
            expect((await sendJson("PUT", "/api/settings/sso", option, "legacy-session")).status).toBe(200);
            expect((await db.select().from(sessionTable)).map((row) => row.token)).toEqual(["legacy-session"]);
        });

        it("blocks passwords, registration and removing SSO", async () => {
            await updateSetting({ registrationEnabled: true });
            expect((await sendJson("POST", "/api/auth/login", memberLogin)).status).toBe(403);
            const input = { email: "x@example.com", password: "password123" };
            expect((await sendJson("POST", "/api/auth/register", input)).status).toBe(403);
            expect((await (await request("/api/auth/me", "")).json()).isRegistrationEnabled).toBe(false);
            expect((await sendJson("DELETE", "/api/settings/sso", {}, "legacy-session")).status).toBe(409);
        });

        it("recovers an admin once and brings passwords back", async () => {
            const input = { email: "admin@example.com", password: "recovered1", recoveryKey };
            const recover = (value: typeof input) => sendJson("POST", "/api/auth/recovery", value);
            expect((await recover({ ...input, recoveryKey: "wrong" })).status).toBe(401);
            expect((await recover({ ...input, email: "member@example.com" })).status).toBe(401);
            expect((await recover(input)).status).toBe(200);
            expect((await recover(input)).status).toBe(401);
            expect((await authService.getOrCreateInstanceSetting()).ssoRequired).toBe(false);
            expect((await sendJson("POST", "/api/auth/login", memberLogin)).status).toBe(200);
            expect((await sendJson("POST", "/api/auth/login", input)).status).toBe(200);
        });

        it("removes SSO once it is no longer required", async () => {
            await oidcService.removeOidcSetting();
            expect((await authService.getMe(null)).isSsoConfigured).toBe(false);
        });
    });
}
