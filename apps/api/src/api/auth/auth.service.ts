import db, {
    instanceSettingTable,
    repositoryTable,
    sessionTable,
    userTable,
    eq,
    count,
    and,
    gt,
    asc,
} from "@proval/db";
import {
    userRoleValueList,
    type AuthCredentialInput,
    type AuthMeResponse,
    type InstanceSettingApplyReviewDefaultInput,
    type InstanceSettingApplyReviewDefaultResponse,
    type InstanceSettingResponse,
    type InstanceSettingUpdateInput,
    type InstanceUserPromptUpdateInput,
    type UserResponse,
    type UserRole,
} from "@proval/types";
import { normalizeUserPrompt } from "../../util/user-prompt.js";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_COOKIE_NAME = "proval_session";

function toUserResponse(user: typeof userTable.$inferSelect): UserResponse {
    return {
        id: user.id,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        lastActiveAt: user.lastActiveAt,
    };
}

const LAST_ACTIVE_INTERVAL_MS = 5 * 60 * 1000;

async function refreshLastActiveAt(userId: string, previous: Date | null): Promise<Date> {
    const now = new Date();
    if (previous && now.getTime() - previous.getTime() < LAST_ACTIVE_INTERVAL_MS) {
        return previous;
    }
    await db.update(userTable).set({ lastActiveAt: now }).where(eq(userTable.id, userId));
    return now;
}

function createSessionToken(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return Buffer.from(bytes).toString("base64url");
}

export function resolveEffectiveReviewConfig(
    repository: { language: string; userPrompt: string | null },
    instanceSetting: { defaultLanguage: string | null; userPrompt: string | null },
): { language: string; userPrompt: string | null } {
    const language = repository.language.trim() || instanceSetting.defaultLanguage?.trim() || "English";
    const instancePrompt = instanceSetting.userPrompt?.trim();
    const repositoryPrompt = repository.userPrompt?.trim();
    const promptSectionList: string[] = [];
    if (instancePrompt) {
        promptSectionList.push(`## Instance instructions\n\n${instancePrompt}`);
    }
    if (repositoryPrompt) {
        promptSectionList.push(`## Repository instructions\n\n${repositoryPrompt}`);
    }
    const userPrompt = promptSectionList.length > 0 ? promptSectionList.join("\n\n") : null;
    return { language, userPrompt };
}

export class AuthService {
    public async getOrCreateInstanceSetting() {
        // Read first so the per request auth check stays a read and only the first ever call writes
        const existing = await db.select().from(instanceSettingTable).where(eq(instanceSettingTable.id, 1)).limit(1);
        if (existing.length > 0) {
            return existing[0];
        }

        const inserted = await db
            .insert(instanceSettingTable)
            .values({
                id: 1,
                authEnabled: false,
                registrationEnabled: false,
            })
            .onConflictDoNothing()
            .returning();

        if (inserted.length > 0) {
            return inserted[0];
        }

        // Another request inserted the row between our read and insert
        const [created] = await db.select().from(instanceSettingTable).where(eq(instanceSettingTable.id, 1)).limit(1);
        return created;
    }

    public async isSetupRequired(): Promise<boolean> {
        // Check if there are any users in the database
        const userList = await db.select({ id: userTable.id }).from(userTable).limit(1);
        return userList.length === 0;
    }

    public toInstanceSettingResponse(setting: typeof instanceSettingTable.$inferSelect): InstanceSettingResponse {
        return {
            isAuthEnabled: setting.authEnabled,
            isRegistrationEnabled: setting.registrationEnabled,
            isRerunInterruptedActivity: setting.rerunInterruptedActivity,
            isWaitForRunningActivityOnShutdown: setting.waitForRunningActivityOnShutdown,
            defaultLanguage: setting.defaultLanguage ?? null,
            userPrompt: setting.userPrompt,
        };
    }

    public async getMe(user: UserResponse | null): Promise<AuthMeResponse> {
        const setting = await this.getOrCreateInstanceSetting();
        const isSetupRequired = await this.isSetupRequired();
        return {
            user,
            isAuthEnabled: setting.authEnabled,
            isRegistrationEnabled: setting.registrationEnabled,
            isSetupRequired,
        };
    }

    public async findUserBySessionToken(token: string): Promise<UserResponse | null> {
        const now = new Date();
        const rowList = await db
            .select({
                user: userTable,
                expiresAt: sessionTable.expiresAt,
            })
            .from(sessionTable)
            .innerJoin(userTable, eq(sessionTable.userId, userTable.id))
            .where(and(eq(sessionTable.token, token), gt(sessionTable.expiresAt, now)))
            .limit(1);

        if (rowList.length === 0) {
            return null;
        }
        const user = rowList[0].user;
        user.lastActiveAt = await refreshLastActiveAt(user.id, user.lastActiveAt);
        return toUserResponse(user);
    }

    private async createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
        const token = createSessionToken();
        const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
        await db.insert(sessionTable).values({
            token,
            userId,
            expiresAt,
        });
        await refreshLastActiveAt(userId, null);
        return { token, expiresAt };
    }

    public async deleteSession(token: string): Promise<void> {
        await db.delete(sessionTable).where(eq(sessionTable.token, token));
    }

    private async createUser(input: AuthCredentialInput, role: "admin" | "user") {
        const email = input.email.trim().toLowerCase();
        if (!email || !input.password) {
            throw new Error("Email and password are required");
        }
        if (input.password.length < 8) {
            throw new Error("Password must be at least 8 characters");
        }

        const passwordHash = await Bun.password.hash(input.password, {
            algorithm: "argon2id",
        });
        const id = Bun.randomUUIDv7();

        try {
            const inserted = await db
                .insert(userTable)
                .values({
                    id,
                    email,
                    passwordHash,
                    role,
                })
                .returning();
            return inserted[0];
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            if (msg.includes("UNIQUE") || msg.includes("unique")) {
                throw new Error("Email already registered");
            }
            throw e;
        }
    }

    public async createInitialAdmin(
        input: AuthCredentialInput,
    ): Promise<{ user: UserResponse; token: string; expiresAt: Date }> {
        const email = input.email.trim().toLowerCase();
        if (!email || !input.password) {
            throw new Error("Email and password are required");
        }
        if (input.password.length < 8) {
            throw new Error("Password must be at least 8 characters");
        }

        const passwordHash = await Bun.password.hash(input.password, {
            algorithm: "argon2id",
        });
        const id = Bun.randomUUIDv7();
        const token = createSessionToken();
        const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

        await this.getOrCreateInstanceSetting();

        try {
            return db.transaction(
                (tx) => {
                    const userCount = tx.select({ value: count() }).from(userTable).get()?.value ?? 0;
                    if (userCount > 0) {
                        throw new Error("Setup already completed");
                    }

                    const user = tx
                        .insert(userTable)
                        .values({
                            id,
                            email,
                            passwordHash,
                            role: "admin",
                        })
                        .returning()
                        .get();

                    tx.update(instanceSettingTable)
                        .set({
                            authEnabled: true,
                            registrationEnabled: false,
                        })
                        .where(eq(instanceSettingTable.id, 1))
                        .run();

                    tx.insert(sessionTable)
                        .values({
                            token,
                            userId: id,
                            expiresAt,
                        })
                        .run();

                    return {
                        user: toUserResponse(user),
                        token,
                        expiresAt,
                    };
                },
                { behavior: "immediate" },
            );
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            if (msg.includes("UNIQUE") || msg.includes("unique")) {
                throw new Error("Email already registered");
            }
            throw e;
        }
    }

    public async registerUser(
        input: AuthCredentialInput,
    ): Promise<{ user: UserResponse; token: string; expiresAt: Date }> {
        const setting = await this.getOrCreateInstanceSetting();
        const isSetupRequired = await this.isSetupRequired();
        if (isSetupRequired) {
            throw new Error("Initial setup required");
        }
        if (!setting.authEnabled) {
            throw new Error("Registration requires authentication to be enabled");
        }
        if (!setting.registrationEnabled) {
            throw new Error("Registration is disabled");
        }

        const user = await this.createUser(input, "user");
        const session = await this.createSession(user.id);
        return {
            user: toUserResponse(user),
            token: session.token,
            expiresAt: session.expiresAt,
        };
    }

    public async login(input: AuthCredentialInput): Promise<{ user: UserResponse; token: string; expiresAt: Date }> {
        const email = input.email.trim().toLowerCase();
        if (!email || !input.password) {
            throw new Error("Email and password are required");
        }

        const userList = await db.select().from(userTable).where(eq(userTable.email, email)).limit(1);
        if (userList.length === 0) {
            throw new Error("Invalid email or password");
        }
        const user = userList[0];
        const isValid = await Bun.password.verify(input.password, user.passwordHash);
        if (!isValid) {
            throw new Error("Invalid email or password");
        }

        const session = await this.createSession(user.id);
        return {
            user: toUserResponse(user),
            token: session.token,
            expiresAt: session.expiresAt,
        };
    }

    public async findUserList(): Promise<UserResponse[]> {
        const rowList = await db.select().from(userTable).orderBy(asc(userTable.email));
        return rowList.map(toUserResponse);
    }

    public async removeUser(id: string, actorId: string): Promise<void> {
        if (id === actorId) {
            throw new Error("Cannot delete the signed-in user");
        }
        const userList = await db.select().from(userTable).where(eq(userTable.id, id)).limit(1);
        const user = userList[0];
        if (!user) {
            throw new Error("User not found");
        }
        if (user.role === "admin") {
            const adminCount =
                (await db.select({ value: count() }).from(userTable).where(eq(userTable.role, "admin")))[0]?.value ?? 0;
            if (adminCount <= 1) {
                throw new Error("Cannot delete the last admin");
            }
        }
        await db.delete(userTable).where(eq(userTable.id, id));
    }

    public async updateUserRole(id: string, role: UserRole, actorId: string): Promise<UserResponse> {
        if (!userRoleValueList.includes(role)) {
            throw new Error("Invalid role");
        }
        if (id === actorId) {
            throw new Error("Cannot change the signed-in user role");
        }
        return db.transaction(
            (tx) => {
                const user = tx.select().from(userTable).where(eq(userTable.id, id)).get();
                if (!user) {
                    throw new Error("User not found");
                }
                if (user.role === "admin" && role !== "admin") {
                    const adminCount =
                        tx.select({ value: count() }).from(userTable).where(eq(userTable.role, "admin")).get()?.value ??
                        0;
                    if (adminCount <= 1) {
                        throw new Error("Cannot demote the last admin");
                    }
                }
                const updated = tx.update(userTable).set({ role }).where(eq(userTable.id, id)).returning().get();
                if (!updated) {
                    throw new Error("User not found");
                }
                return toUserResponse(updated);
            },
            { behavior: "immediate" },
        );
    }

    public async updateInstanceSetting(input: InstanceSettingUpdateInput): Promise<InstanceSettingResponse> {
        if (
            typeof input.isAuthEnabled !== "boolean" ||
            typeof input.isRegistrationEnabled !== "boolean" ||
            typeof input.isRerunInterruptedActivity !== "boolean" ||
            typeof input.isWaitForRunningActivityOnShutdown !== "boolean"
        ) {
            throw new Error(
                "isAuthEnabled, isRegistrationEnabled, isRerunInterruptedActivity and isWaitForRunningActivityOnShutdown are required",
            );
        }

        if (input.isRegistrationEnabled && !input.isAuthEnabled) {
            throw new Error("Registration cannot be enabled while authentication is disabled");
        }

        const current = await this.getOrCreateInstanceSetting();
        const nextAuth = input.isAuthEnabled;
        const nextRegistration = input.isAuthEnabled ? input.isRegistrationEnabled : false;
        const nextRerunInterrupted = input.isRerunInterruptedActivity;
        const nextWaitOnShutdown = input.isWaitForRunningActivityOnShutdown;

        let nextDefaultLanguage = current.defaultLanguage ?? null;
        if (input.defaultLanguage !== undefined) {
            if (input.defaultLanguage !== null && typeof input.defaultLanguage !== "string") {
                throw new Error("defaultLanguage must be a string or null");
            }
            nextDefaultLanguage = input.defaultLanguage?.trim() || null;
        }

        if (
            nextAuth === current.authEnabled &&
            nextRegistration === current.registrationEnabled &&
            nextRerunInterrupted === current.rerunInterruptedActivity &&
            nextWaitOnShutdown === current.waitForRunningActivityOnShutdown &&
            nextDefaultLanguage === (current.defaultLanguage ?? null)
        ) {
            return this.toInstanceSettingResponse(current);
        }

        const updated = await db
            .update(instanceSettingTable)
            .set({
                authEnabled: nextAuth,
                registrationEnabled: nextRegistration,
                rerunInterruptedActivity: nextRerunInterrupted,
                waitForRunningActivityOnShutdown: nextWaitOnShutdown,
                defaultLanguage: nextDefaultLanguage,
            })
            .where(eq(instanceSettingTable.id, 1))
            .returning();
        return this.toInstanceSettingResponse(updated[0]);
    }

    public async updateUserPrompt(
        input: Partial<InstanceUserPromptUpdateInput> | null,
    ): Promise<InstanceSettingResponse> {
        if (input?.userPrompt === undefined) {
            throw new Error("Custom instructions are required");
        }
        const userPrompt = normalizeUserPrompt(input.userPrompt);
        await this.getOrCreateInstanceSetting();
        const updated = await db
            .update(instanceSettingTable)
            .set({ userPrompt })
            .where(eq(instanceSettingTable.id, 1))
            .returning();
        return this.toInstanceSettingResponse(updated[0]);
    }

    public async applyReviewDefaultToRepositoryList(
        input: InstanceSettingApplyReviewDefaultInput,
    ): Promise<InstanceSettingApplyReviewDefaultResponse> {
        const applyLanguage = input.applyLanguage === true;
        const clearRepositoryPrompt = input.clearRepositoryPrompt === true;
        if (!applyLanguage && !clearRepositoryPrompt) {
            throw new Error("Select at least one default to apply");
        }
        const patch: { language?: string; userPrompt?: string | null } = {};
        if (applyLanguage) patch.language = "";
        if (clearRepositoryPrompt) patch.userPrompt = null;

        const updatedList = await db.update(repositoryTable).set(patch).returning({ id: repositoryTable.id });
        return { updatedCount: updatedList.length };
    }
}

export const authService = new AuthService();
