import db, {
    apiTokenTable,
    instanceSettingTable,
    sessionTable,
    userTable,
    eq,
    ne,
    and,
    isNull,
    type User,
} from "@proval/db";
import type {
    InstanceSettingResponse,
    OidcLoginErrorCode,
    OidcSettingInput,
    RecoveryInput,
    SsoOptionUpdateInput,
    UserResponse,
} from "@proval/types";
import * as oidc from "openid-client";
import { decrypt, encrypt } from "../../util/encrypt.js";
import { authService } from "./auth.service.js";

// Short so a user removed from the identity provider loses dashboard access within a day.
const OIDC_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const OIDC_STATE_TTL_SECOND = 10 * 60;

type OidcSetting = {
    issuer: string;
    clientId: string;
    clientSecret: string;
    scopes: string;
};

export type OidcState = {
    /** login signs in, link connects the signed in user, configure also saves the setting the admin entered. */
    intent: "login" | "link" | "configure";
    /** The whole state is encrypted, so configure carries its draft here and saves it only on success. */
    setting: OidcSetting;
    userId: string | null;
    state: string;
    nonce: string;
    codeVerifier: string;
    redirectUri: string;
    nextPath: string;
    expiresAt: number;
};

export type OidcIdentity = {
    issuer: string;
    subject: string;
    email: string;
    isEmailVerified: boolean;
};

/** Keeps a post login redirect on this site and falls back to the dashboard root otherwise. */
export function sanitizeNextPath(next: string | null | undefined): string {
    // Browsers read //host and /\host as another origin and silently drop control characters.
    // eslint-disable-next-line no-control-regex
    return next && /^\/(?![/\\])[^\\\u0000-\u001f]*$/.test(next) ? next : "/";
}

function discoverOidcIssuer(setting: OidcSetting): Promise<oidc.Configuration> {
    const url = new URL(setting.issuer);
    // Self hosted identity providers on a LAN often run over plain http.
    const execute = url.protocol === "http:" ? [oidc.allowInsecureRequests] : [];
    return oidc.discovery(url, setting.clientId, undefined, oidc.ClientSecretBasic(setting.clientSecret), {
        execute: [...execute, oidc.enableNonRepudiationChecks],
    });
}

function oidcError(code: OidcLoginErrorCode): Error {
    return new Error(code);
}

async function hashPassword(password: string | undefined): Promise<string> {
    if (!password || password.length < 8) {
        throw new Error("Password must be at least 8 characters");
    }
    return Bun.password.hash(password, { algorithm: "argon2id" });
}

export class OidcService {
    /** Returns the provider authorization URL and the encrypted state to keep in a cookie until the callback. */
    public async startOidcLogin(
        redirectUri: string,
        next: string | undefined,
        user: UserResponse | null,
        input?: OidcSettingInput,
    ): Promise<{ url: string; stateCookie: string }> {
        const current = await authService.getOrCreateInstanceSetting();
        let setting: OidcSetting;
        if (input) {
            setting = {
                issuer: input.oidcIssuer?.trim() ?? "",
                clientId: input.oidcClientId?.trim() ?? "",
                clientSecret:
                    input.oidcClientSecret?.trim() ||
                    (current.oidcClientSecret ? decrypt(current.oidcClientSecret) : ""),
                scopes: input.oidcScopes?.trim().replace(/\s+/g, " ") || current.oidcScopes,
            };
            if (!setting.issuer || !setting.clientId || !setting.clientSecret) {
                throw new Error("Issuer URL, client ID and client secret are required");
            }
            if (!(URL.canParse(setting.issuer) && /^https?:$/.test(new URL(setting.issuer).protocol))) {
                throw new Error("Issuer URL must be an absolute http or https URL");
            }
            if (!setting.scopes.split(" ").includes("openid")) {
                throw new Error("OIDC scopes must include openid");
            }
        } else {
            if (!current.oidcIssuer || !current.oidcClientId || !current.oidcClientSecret) {
                throw oidcError("oidc_unavailable");
            }
            setting = {
                issuer: current.oidcIssuer,
                clientId: current.oidcClientId,
                clientSecret: decrypt(current.oidcClientSecret),
                scopes: current.oidcScopes,
            };
        }

        const config = await discoverOidcIssuer(setting);
        const state: OidcState = {
            intent: input ? "configure" : user ? "link" : "login",
            setting,
            userId: user?.id ?? null,
            state: oidc.randomState(),
            nonce: oidc.randomNonce(),
            codeVerifier: oidc.randomPKCECodeVerifier(),
            redirectUri,
            nextPath: sanitizeNextPath(next),
            expiresAt: Date.now() + OIDC_STATE_TTL_SECOND * 1000,
        };
        const url = oidc.buildAuthorizationUrl(config, {
            redirect_uri: redirectUri,
            scope: setting.scopes,
            code_challenge: await oidc.calculatePKCECodeChallenge(state.codeVerifier),
            code_challenge_method: "S256",
            state: state.state,
            nonce: state.nonce,
        });
        return { url: url.href, stateCookie: encrypt(JSON.stringify(state)) };
    }

    /** Null for a missing, forged or expired state cookie. */
    public readOidcState(stateCookie: string | undefined): OidcState | null {
        try {
            const state: OidcState = JSON.parse(decrypt(stateCookie ?? ""));
            return state.expiresAt > Date.now() ? state : null;
        } catch {
            return null;
        }
    }

    /** Only login returns a session. Link and configure keep the one that started them. */
    public async completeOidcLogin(
        callbackSearch: string,
        state: OidcState | null,
        sessionUser: UserResponse | null,
    ): Promise<{ session: { token: string; expiresAt: Date } | null; nextPath: string }> {
        if (!state) {
            throw oidcError("oidc_invalid_state");
        }
        if (state.intent !== "login" && sessionUser?.id !== state.userId) {
            throw oidcError("oidc_invalid_state");
        }
        if (state.intent === "configure" && sessionUser?.role !== "admin") {
            throw oidcError("oidc_invalid_state");
        }

        const config = await discoverOidcIssuer(state.setting);
        // Rebuild the callback URL from the redirect URI sent at start so the token request repeats it exactly.
        const callbackUrl = new URL(state.redirectUri);
        callbackUrl.search = callbackSearch;
        // Verifies state, PKCE, and the ID token signature, issuer, audience, expiry and nonce.
        const tokenResponse = await oidc.authorizationCodeGrant(config, callbackUrl, {
            pkceCodeVerifier: state.codeVerifier,
            expectedState: state.state,
            expectedNonce: state.nonce,
            idTokenExpected: true,
        });
        const claims = tokenResponse.claims();
        if (!claims) {
            throw oidcError("oidc_failed");
        }
        // Some providers such as Authelia only put email in the userinfo response.
        const profile =
            claims.email || !config.serverMetadata().userinfo_endpoint
                ? claims
                : await oidc.fetchUserInfo(config, tokenResponse.access_token, claims.sub);
        const identity: OidcIdentity = {
            issuer: claims.iss,
            subject: claims.sub,
            email: typeof profile.email === "string" ? profile.email : "",
            isEmailVerified: profile.email_verified === true,
        };

        if (state.intent === "login") {
            const user = await this.findOrCreateOidcUser(identity);
            return { session: await authService.createSession(user.id, OIDC_SESSION_TTL_MS), nextPath: state.nextPath };
        }
        this.linkOidcIdentity(state.userId!, identity, state.intent === "configure" ? state.setting : undefined);
        return { session: null, nextPath: state.intent === "configure" ? "/admin" : "/settings" };
    }

    /** Connects the identity to a signed in user and keeps the password. */
    public linkOidcIdentity(userId: string, identity: OidcIdentity, setting?: OidcSetting): void {
        db.transaction(
            (tx) => {
                const taken = tx
                    .select({ id: userTable.id })
                    .from(userTable)
                    .where(and(eq(userTable.oidcIssuer, identity.issuer), eq(userTable.oidcSubject, identity.subject)))
                    .get();
                if (taken && taken.id !== userId) {
                    throw oidcError("oidc_account_conflict");
                }
                tx.update(userTable)
                    .set({ oidcIssuer: identity.issuer, oidcSubject: identity.subject })
                    .where(eq(userTable.id, userId))
                    .run();
                if (setting) {
                    // Connections to a previous provider no longer work.
                    tx.update(userTable)
                        .set({ oidcIssuer: null, oidcSubject: null })
                        .where(ne(userTable.oidcIssuer, identity.issuer))
                        .run();
                    tx.update(instanceSettingTable)
                        .set({
                            oidcIssuer: setting.issuer,
                            oidcClientId: setting.clientId,
                            oidcClientSecret: encrypt(setting.clientSecret),
                            oidcScopes: setting.scopes,
                        })
                        .where(eq(instanceSettingTable.id, 1))
                        .run();
                }
            },
            { behavior: "immediate" },
        );
    }

    public async findOrCreateOidcUser(identity: OidcIdentity): Promise<User> {
        const [linked] = await db
            .select()
            .from(userTable)
            .where(and(eq(userTable.oidcIssuer, identity.issuer), eq(userTable.oidcSubject, identity.subject)))
            .limit(1);
        if (linked) {
            return linked;
        }

        const email = identity.email.trim().toLowerCase();
        if (!email) {
            throw oidcError("oidc_email_required");
        }
        // Linking and creating both bind this email to the identity, so the provider must vouch for it.
        if (!identity.isEmailVerified) {
            throw oidcError("oidc_email_unverified");
        }

        const [existing] = await db.select().from(userTable).where(eq(userTable.email, email)).limit(1);
        if (existing) {
            // An email claim alone must not grant admin access.
            if (existing.role === "admin") {
                throw oidcError("oidc_admin_link_required");
            }
            // Registration never verifies emails, so whoever created this account may not own the address.
            // Drop every credential they could still hold.
            return db.transaction(
                (tx) => {
                    tx.delete(sessionTable).where(eq(sessionTable.userId, existing.id)).run();
                    tx.delete(apiTokenTable).where(eq(apiTokenTable.userId, existing.id)).run();
                    return tx
                        .update(userTable)
                        .set({ oidcIssuer: identity.issuer, oidcSubject: identity.subject, passwordHash: null })
                        .where(eq(userTable.id, existing.id))
                        .returning()
                        .get();
                },
                { behavior: "immediate" },
            );
        }

        if (!(await authService.getOrCreateInstanceSetting()).ssoRegistrationEnabled) {
            throw oidcError("oidc_not_registered");
        }
        const [created] = await db
            .insert(userTable)
            .values({
                id: Bun.randomUUIDv7(),
                email,
                role: "user",
                oidcIssuer: identity.issuer,
                oidcSubject: identity.subject,
            })
            .returning();
        return created;
    }

    /** Gives a user who joined through SSO a password. */
    public async setPassword(userId: string, password: string | undefined): Promise<void> {
        const passwordHash = await hashPassword(password);
        const updated = await db
            .update(userTable)
            .set({ passwordHash })
            .where(and(eq(userTable.id, userId), isNull(userTable.passwordHash)))
            .returning({ id: userTable.id });
        if (updated.length === 0) {
            throw new Error("Password is already set");
        }
    }

    public async updateSsoOption(
        input: SsoOptionUpdateInput,
        actor: UserResponse,
        sessionToken: string,
    ): Promise<InstanceSettingResponse> {
        if (typeof input.isSsoRequired !== "boolean" || typeof input.isSsoRegistrationEnabled !== "boolean") {
            throw new Error("isSsoRequired and isSsoRegistrationEnabled are required");
        }
        const current = await authService.getOrCreateInstanceSetting();
        if (!current.oidcIssuer) {
            throw new Error("Set up SSO first");
        }
        const isTurningOn = input.isSsoRequired && !current.ssoRequired;
        if (isTurningOn && !actor.hasOidc) {
            throw new Error("Connect your own account to SSO first");
        }
        if (isTurningOn && !current.recoveryKeyHash) {
            throw new Error("Create a recovery key first");
        }
        const updated = db.transaction((tx) => {
            if (isTurningOn) {
                // Sessions do not record how they started, so everyone else signs in again through SSO.
                tx.delete(sessionTable).where(ne(sessionTable.token, sessionToken)).run();
            }
            return tx
                .update(instanceSettingTable)
                .set({
                    ssoRequired: input.isSsoRequired,
                    ssoRegistrationEnabled: input.isSsoRegistrationEnabled,
                    ...(current.ssoRequired && !input.isSsoRequired ? { recoveryKeyHash: null } : {}),
                })
                .where(eq(instanceSettingTable.id, 1))
                .returning()
                .get();
        });
        return authService.toInstanceSettingResponse(updated);
    }

    public async removeOidcSetting(): Promise<void> {
        if ((await authService.getOrCreateInstanceSetting()).ssoRequired) {
            throw new Error("Turn off Require SSO before removing SSO");
        }
        await db
            .update(instanceSettingTable)
            .set({
                oidcIssuer: null,
                oidcClientId: null,
                oidcClientSecret: null,
                ssoRegistrationEnabled: false,
                recoveryKeyHash: null,
            })
            .where(eq(instanceSettingTable.id, 1));
    }

    /** Replaces the recovery key. The key is returned once and only its hash is kept. */
    public async createRecoveryKey(): Promise<string> {
        const recoveryKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
        const recoveryKeyHash = await Bun.password.hash(recoveryKey, { algorithm: "argon2id" });
        await db.update(instanceSettingTable).set({ recoveryKeyHash }).where(eq(instanceSettingTable.id, 1));
        return recoveryKey;
    }

    /** Resets an admin password and turns off Require SSO. The key works once. */
    public async recoverAdmin(input: RecoveryInput): Promise<void> {
        const email = input.email?.trim().toLowerCase();
        const recoveryKey = input.recoveryKey?.trim();
        const passwordHash = await hashPassword(input.password);
        const setting = await authService.getOrCreateInstanceSetting();
        const [user] = email ? await db.select().from(userTable).where(eq(userTable.email, email)).limit(1) : [];
        const isKeyValid =
            setting.ssoRequired &&
            !!setting.recoveryKeyHash &&
            !!recoveryKey &&
            (await Bun.password.verify(recoveryKey, setting.recoveryKeyHash));
        if (!isKeyValid || user?.role !== "admin") {
            throw new Error("Invalid email or recovery key");
        }
        db.transaction((tx) => {
            // A rebuilt provider issues new subjects, so the admin connects SSO again afterwards.
            tx.update(userTable)
                .set({ passwordHash, oidcIssuer: null, oidcSubject: null })
                .where(eq(userTable.id, user.id))
                .run();
            tx.delete(sessionTable).where(eq(sessionTable.userId, user.id)).run();
            tx.update(instanceSettingTable)
                .set({ ssoRequired: false, recoveryKeyHash: null })
                .where(eq(instanceSettingTable.id, 1))
                .run();
        });
    }
}

export const oidcService = new OidcService();
