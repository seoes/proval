import { check, index, integer, sqliteTable, text, unique, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
export * from "drizzle-orm";

const timeStamp = {
    createdAt: integer({ mode: "timestamp" })
        .notNull()
        .default(sql`(unixepoch())`),
    updatedAt: integer({ mode: "timestamp" })
        .notNull()
        .default(sql`(unixepoch())`)
        .$onUpdateFn(() => sql`(unixepoch())`),
};

export const instanceSettingTable = sqliteTable("instance_setting", {
    id: integer().primaryKey(),
    authEnabled: integer({ mode: "boolean" }).notNull().default(false),
    registrationEnabled: integer({ mode: "boolean" }).notNull().default(false),
    rerunInterruptedActivity: integer({ mode: "boolean" }).notNull().default(false),
    waitForRunningActivityOnShutdown: integer({ mode: "boolean" }).notNull().default(false),
    userPrompt: text(),
    oidcIssuer: text(),
    oidcClientId: text(),
    oidcClientSecret: text(),
    oidcScopes: text().notNull().default("openid email profile"),
    ssoRequired: integer({ mode: "boolean" }).notNull().default(false),
    ssoRegistrationEnabled: integer({ mode: "boolean" }).notNull().default(false),
    // Argon2id hash. The recovery key itself is shown once and never stored.
    recoveryKeyHash: text(),
    ...timeStamp,
});
export type InstanceSetting = typeof instanceSettingTable.$inferSelect;

export const userTable = sqliteTable(
    "user",
    {
        id: text().primaryKey(),
        email: text().notNull().unique(),
        // Null for users who only sign in through SSO.
        passwordHash: text(),
        role: text({ enum: ["admin", "user"] })
            .notNull()
            .default("user"),
        oidcIssuer: text(),
        oidcSubject: text(),
        lastActiveAt: integer({ mode: "timestamp" }),
        ...timeStamp,
    },
    (table) => [uniqueIndex("user_oidc_identity_idx").on(table.oidcIssuer, table.oidcSubject)],
);
export type User = typeof userTable.$inferSelect;

export const sessionTable = sqliteTable(
    "session",
    {
        token: text().primaryKey(),
        userId: text()
            .notNull()
            .references(() => userTable.id, { onDelete: "cascade" }),
        expiresAt: integer({ mode: "timestamp" }).notNull(),
        ...timeStamp,
    },
    (table) => [index("session_user_id_idx").on(table.userId)],
);

export const apiTokenTable = sqliteTable(
    "api_token",
    {
        id: integer().primaryKey({ autoIncrement: true }),
        name: text().notNull(),
        // SHA-256 of the secret. The secret itself is shown once and never stored.
        tokenHash: text().notNull().unique(),
        // Leading characters of the secret, kept so the dashboard can identify a
        // token without holding anything usable.
        tokenPrefix: text().notNull(),
        // Comma separated scope list. Empty means the token can reach nothing.
        scopeList: text().notNull().default(""),
        userId: text()
            .notNull()
            .references(() => userTable.id, { onDelete: "cascade" }),
        expiresAt: integer({ mode: "timestamp" }),
        lastUsedAt: integer({ mode: "timestamp" }),
        ...timeStamp,
    },
    (table) => [index("api_token_user_id_idx").on(table.userId)],
);
export type ApiToken = typeof apiTokenTable.$inferSelect;

export const modelProviderTable = sqliteTable("model_provider", {
    id: integer().primaryKey({ autoIncrement: true }),
    provider: text({ enum: ["openai", "openai_responses", "anthropic"] }).notNull(), // TODO: add ollama, llama.cpp
    label: text().notNull(),
    baseUrl: text().notNull(),
    apiKey: text(),
    authMethod: text({ enum: ["api_key", "xai_oauth", "openai_oauth"] })
        .notNull()
        .default("api_key"),
    oauthCredential: text(),
    oauthStatus: text({ enum: ["authorized", "reauthorization_required"] }),
    timeoutSecond: integer().notNull().default(600),
    requestConcurrency: integer("request_concurrency"),
    activityConcurrency: integer("activity_concurrency"),
    // Most review units one review may plan. Null leaves it to the planner.
    reviewUnitCap: integer("review_unit_cap"),
    earlyLimitFiveHourPercent: integer("early_limit_five_hour_percent"),
    earlyLimitWeeklyPercent: integer("early_limit_weekly_percent"),
    earlyLimitMonthlyPercent: integer("early_limit_monthly_percent"),
    rateLimitResetAt: integer({ mode: "timestamp" }),
    rateLimitDescription: text(),

    ...timeStamp,
});
export type ModelProvider = typeof modelProviderTable.$inferSelect;

export const githubAppTable = sqliteTable("github_app", {
    id: integer().primaryKey({ autoIncrement: true }),
    appId: integer().notNull().unique(),
    slug: text().notNull().unique(),
    privateKey: text().notNull(),
    webhookSecret: text().notNull().default(""),
    ...timeStamp,
});
export type GitHubApp = typeof githubAppTable.$inferSelect;
export type GitHubAppInsert = typeof githubAppTable.$inferInsert;

export const githubInstallationTable = sqliteTable("github_installation", {
    id: integer().primaryKey({ autoIncrement: true }),
    installationId: integer().notNull().unique(),
    appId: integer().references(() => githubAppTable.id, { onDelete: "cascade" }),
    ...timeStamp,
});
export type GitHubInstallation = typeof githubInstallationTable.$inferSelect;

export const gitProviderAccessTable = sqliteTable(
    "git_provider_access",
    {
        id: integer().primaryKey({ autoIncrement: true }),
        provider: text({ enum: ["gitlab", "forgejo"] }).notNull(),
        name: text().notNull(),
        baseUrl: text().notNull(),
        accessToken: text().notNull(),
        autoCreateEnabled: integer({ mode: "boolean" }).notNull().default(false),
        defaultWebhookSecret: text(),
        defaultWebhookSigningToken: text(),
        defaultModelProviderId: integer().references(() => modelProviderTable.id, { onDelete: "set null" }),
        defaultAutoRetry: integer({ mode: "boolean" }).notNull().default(false),
        defaultMaxRetries: integer().notNull().default(1),
        defaultModelName: text(),
        defaultLanguage: text(),
        defaultPrEnabled: integer({ mode: "boolean" }),
        defaultPrMinAccessLevel: integer(),
        defaultPrInlineReview: integer({ mode: "boolean" }),
        defaultPrReviewOnPush: text({ enum: ["off", "on_first_push", "on_every_push"] }),
        defaultPrReviewOnTrigger: integer({ mode: "boolean" }),
        defaultPrReviewOnReviewer: integer({ mode: "boolean" }).notNull().default(false),
        defaultPrReviewOnClose: text({ enum: ["continue", "continue_if_started", "cancel"] }).default("continue"),
        defaultPrIgnoreDraft: integer({ mode: "boolean" }),
        defaultPrReplyEnabled: integer({ mode: "boolean" }),
        defaultPrMentionOnly: integer({ mode: "boolean" }),
        defaultIssueEnabled: integer({ mode: "boolean" }),
        defaultIssueMinAccessLevel: integer(),
        defaultIssueCommentOnOpenEnabled: integer({ mode: "boolean" }),
        defaultIssueLabelOnOpenEnabled: integer({ mode: "boolean" }),
        defaultIssueReplyEnabled: integer({ mode: "boolean" }),
        defaultIssueMentionOnly: integer({ mode: "boolean" }),
        ...timeStamp,
    },
    (table) => [
        unique().on(table.provider, table.baseUrl),
        check("access_max_retries", sql`${table.defaultMaxRetries} in (1, 2, 3)`),
    ],
);
export type Access = typeof gitProviderAccessTable.$inferSelect;
export type AccessInsert = typeof gitProviderAccessTable.$inferInsert;

export const repositoryTable = sqliteTable(
    "repository",
    {
        id: integer().primaryKey({ autoIncrement: true }),

        path: text().notNull(),
        description: text(),
        provider: text({ enum: ["gitlab", "github", "forgejo"] }).notNull(),
        webhookSecret: text(),
        webhookSigningToken: text(),
        autoRetry: integer({ mode: "boolean" }).notNull().default(false),
        maxRetries: integer().notNull().default(1),
        language: text().notNull().default("English"),

        // github access configs
        githubInstallationId: integer().references(() => githubInstallationTable.id),
        githubRepositoryId: integer(),

        // gitlab/forgejo provider access configs
        gitProviderAccessId: integer().references(() => gitProviderAccessTable.id, {
            onDelete: "restrict",
        }),
        gitProviderRepositoryId: integer(),

        // gitlab access configs
        accessToken: text(),
        accessTokenId: integer(),

        // @@@@@@@@@@@@@@@
        // Pull Request
        // @@@@@@@@@@@@@@@

        prEnabled: integer({ mode: "boolean" }).notNull().default(true),
        prMinAccessLevel: integer().notNull().default(0),

        // Pull Request Review
        prInlineReview: integer({ mode: "boolean" }).notNull().default(true),
        prReviewOnPush: text({ enum: ["off", "on_first_push", "on_every_push"] })
            .notNull()
            .default("on_every_push"),
        prReviewOnTrigger: integer({ mode: "boolean" }).notNull().default(true),
        prReviewOnReviewer: integer({ mode: "boolean" }),
        prReviewOnClose: text({ enum: ["continue", "continue_if_started", "cancel"] })
            .notNull()
            .default("continue"),
        prIgnoreDraft: integer({ mode: "boolean" }).notNull().default(true),
        // Triage always runs and logs its outcome. Only when this is on does it change the review depth or skip it.
        prTriageEnabled: integer({ mode: "boolean" }).notNull().default(false),
        prArtifactEnabled: integer({ mode: "boolean" }).notNull().default(false),
        prApprovalEnabled: integer({ mode: "boolean" }).notNull().default(false),
        prAllowedTargetBranchList: text({ mode: "json" }).$type<string[]>().notNull().default([]),
        userPrompt: text(),

        // Pull Request Reply
        prReplyEnabled: integer({ mode: "boolean" }).notNull().default(true),
        prMentionOnly: integer({ mode: "boolean" }).notNull().default(false),

        // @@@@@@@@@@@@@@@
        // Issue
        // @@@@@@@@@@@@@@@

        issueEnabled: integer({ mode: "boolean" }).notNull().default(true),
        issueMinAccessLevel: integer().notNull().default(0),

        // Issue Comment on Open
        issueCommentOnOpenEnabled: integer({ mode: "boolean" }).notNull().default(true),
        issueLabelOnOpenEnabled: integer({ mode: "boolean" }).notNull().default(true),

        // Issue Reply
        issueReplyEnabled: integer({ mode: "boolean" }).notNull().default(true),
        issueMentionOnly: integer({ mode: "boolean" }).notNull().default(false),

        modelProviderId: integer().references(() => modelProviderTable.id),
        modelName: text().notNull().default(""),
        reasoningEffort: text(),

        ...timeStamp,
    },
    (table) => [
        unique().on(table.gitProviderRepositoryId, table.gitProviderAccessId),
        check("repository_max_retries", sql`${table.maxRetries} in (1, 2, 3)`),
    ],
);
export type Repository = typeof repositoryTable.$inferSelect;
export type RepositoryInsert = typeof repositoryTable.$inferInsert;

export type ActivityLogEntryJson = {
    type?: "common" | "tool-call" | "tool-result" | "tool-error";
    timestamp: string;
    level: "info" | "warn" | "error" | "debug";
    label?: string;
    step?: string;
    message: string;
    toolName?: string;
    toolCallId?: string;
};

export const activityTable = sqliteTable(
    "activity",
    {
        id: integer().primaryKey({ autoIncrement: true }),
        repositoryId: integer().references(() => repositoryTable.id, { onDelete: "set null" }),
        repositoryPath: text().notNull(),
        provider: text({ enum: ["gitlab", "github", "forgejo"] }).notNull(),
        modelProviderId: integer().references(() => modelProviderTable.id, { onDelete: "set null" }),
        modelName: text().notNull(),
        reasoningEffort: text(),
        type: text({ enum: ["pr_review", "pr_reply", "issue_open", "issue_reply"] }).notNull(),
        status: text({ enum: ["queued", "started", "completed", "failed", "canceled"] }).notNull(),
        targetIid: integer().notNull(),
        targetCommentId: integer(),
        targetInlineReviewId: text(),
        headSha: text(),
        // Merge base of the head with the target branch, so a rebased branch can be compared to the last review.
        startSha: text(),
        approvalStatus: text({ enum: ["approved", "held"] }),
        inputToken: integer(),
        cachedInputToken: integer(),
        outputToken: integer(),
        errorMessage: text(),
        // Reviews the whole pull request again even when its head was already reviewed.
        forced: integer({ mode: "boolean" }).notNull().default(false),
        logVersion: text({ enum: ["1"] }),
        logs: text({ mode: "json" }).$type<ActivityLogEntryJson[]>().notNull().default([]),
        retryCount: integer().notNull().default(0),
        retryAt: integer({ mode: "timestamp_ms" }),
        queuedAt: integer({ mode: "timestamp" })
            .notNull()
            .default(sql`(unixepoch())`),
        startedAt: integer({ mode: "timestamp" }),
        completedAt: integer({ mode: "timestamp" }),
        ...timeStamp,
    },
    (table) => [
        index("activity_repository_id_created_at_idx").on(table.repositoryId, table.createdAt),
        index("activity_model_provider_id_created_at_idx").on(table.modelProviderId, table.createdAt),
        uniqueIndex("activity_one_queued_pr_review")
            .on(table.repositoryId, table.targetIid)
            .where(sql`${table.type} = 'pr_review' AND ${table.status} = 'queued'`),
        uniqueIndex("activity_one_started_pr_review")
            .on(table.repositoryId, table.targetIid)
            .where(sql`${table.type} = 'pr_review' AND ${table.status} = 'started'`),
    ],
);
export type Activity = typeof activityTable.$inferSelect;

export const artifactTable = sqliteTable(
    "artifact",
    {
        id: integer().primaryKey({ autoIncrement: true }),
        activityId: integer()
            .references(() => activityTable.id, { onDelete: "cascade" })
            .notNull(),
        name: text().notNull(),
        // Inner body HTML only. The dashboard adds the document frame and style when it renders.
        body: text().notNull(),
        ...timeStamp,
    },
    (table) => [unique().on(table.activityId, table.name)],
);
export type Artifact = typeof artifactTable.$inferSelect;

export const commentTable = sqliteTable(
    "comment",
    {
        id: integer().primaryKey({ autoIncrement: true }),
        activityId: integer()
            .references(() => activityTable.id, { onDelete: "cascade" })
            .notNull(),
        body: text().notNull(),
        type: text({ enum: ["comment", "inline_review"] }).notNull(),
        commentId: integer().notNull(),
        ...timeStamp,
    },
    (table) => [
        unique().on(table.activityId, table.type, table.commentId),
        index("comment_comment_id_type_idx").on(table.commentId, table.type),
    ],
);
