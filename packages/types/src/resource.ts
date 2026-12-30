import type {
    Access,
    AccessInsert,
    ApiToken,
    GitHubApp,
    GitHubAppInsert,
    GitHubInstallation,
    ModelProvider,
    Repository,
    RepositoryInsert,
    User,
} from "@proval/db/schema";
import type { KnowledgeSelectionMode } from "./knowledge.js";

export function isValidMaxRetries(value: unknown): value is number {
    return value === 1 || value === 2 || value === 3;
}

export type RepositoryResponse = Omit<
    Repository,
    "webhookSecret" | "webhookSigningToken" | "accessToken" | "accessTokenId"
> & {
    lastUsedAt: Date | null;
    knowledgeSourceIdList: number[];
};
export type ModelProviderResponse = Pick<
    ModelProvider,
    | "id"
    | "provider"
    | "label"
    | "baseUrl"
    | "timeoutSecond"
    | "requestConcurrency"
    | "activityConcurrency"
    | "reviewUnitCap"
    | "earlyLimitFiveHourPercent"
    | "earlyLimitWeeklyPercent"
    | "earlyLimitMonthlyPercent"
    | "authMethod"
    | "oauthStatus"
    | "rateLimitResetAt"
    | "rateLimitDescription"
    | "createdByUserId"
    | "createdAt"
    | "updatedAt"
> & { canEdit: boolean };
export type ModelProviderCreateInput = Pick<ModelProvider, "provider" | "label" | "baseUrl"> & {
    apiKey: string;
    timeoutSecond?: number;
    requestConcurrency?: number | null;
    activityConcurrency?: number | null;
    reviewUnitCap?: number | null;
    earlyLimitFiveHourPercent?: number | null;
    earlyLimitWeeklyPercent?: number | null;
    earlyLimitMonthlyPercent?: number | null;
};
export type OAuthAttemptInput = Pick<ModelProvider, "label" | "timeoutSecond"> & {
    authMethod: Exclude<ModelProvider["authMethod"], "api_key">;
    modelProviderId?: number;
    requestConcurrency?: number | null;
    activityConcurrency?: number | null;
    reviewUnitCap?: number | null;
};
export type OAuthAttemptResponse = {
    id: string;
    label: string;
    timeoutSecond: number;
    requestConcurrency: number | null;
    activityConcurrency: number | null;
    reviewUnitCap: number | null;
    status: "pending" | "authorized" | "denied" | "expired" | "cancelled" | "failed";
    userCode: string;
    verificationUri: string;
    expiresAt: number;
    modelProviderId?: number;
    error?: string;
};
export type AccessResponse = Omit<Access, "accessToken" | "defaultWebhookSecret" | "defaultWebhookSigningToken"> & {
    hasDefaultWebhookSecret: boolean;
    hasDefaultWebhookSigningToken: boolean;
};

export type GitHubAppResponse = Omit<GitHubApp, "privateKey" | "webhookSecret">;
export type GitHubInstallationResponse = GitHubInstallation & {
    accountName: string;
    accountType: "User" | "Organization";
};

export type GitHubRepositoryResponse = {
    id: number;
    fullName: string;
    private: boolean;
    alreadyConnected: boolean;
};

// Update types (for PUT - excludes sensitive fields)
export type RepositoryUpdateInput = Partial<
    Omit<RepositoryInsert, "webhookSecret" | "webhookSigningToken" | "createdAt" | "updatedAt">
> & {
    knowledgeSourceIdList?: number[];
};
export type ModelProviderUpdateInput = Partial<
    Pick<
        ModelProvider,
        | "provider"
        | "label"
        | "baseUrl"
        | "timeoutSecond"
        | "requestConcurrency"
        | "activityConcurrency"
        | "reviewUnitCap"
        | "earlyLimitFiveHourPercent"
        | "earlyLimitWeeklyPercent"
        | "earlyLimitMonthlyPercent"
    >
>;
export type AccessUpdateInput = Partial<Omit<AccessInsert, "accessToken" | "createdAt" | "updatedAt">>;

// Create input types (sensitive fields included)
export type RepositoryCreateInput = Omit<RepositoryInsert, "id" | "createdAt" | "updatedAt"> & {
    knowledgeSourceIdList?: number[];
};
export type AccessCreateInput = Pick<AccessInsert, "provider" | "name" | "baseUrl" | "accessToken">;
export type GitHubAppCreateInput = Pick<GitHubAppInsert, "appId" | "slug" | "privateKey" | "webhookSecret">;

// Secret input types (for PATCH - sensitive fields only)
export type SecretInput = { value: string };

// Domain enums (derived from schema)
export type RepositoryProvider = Repository["provider"];
export type AccessProvider = Access["provider"];
export type LlmApiProvider = ModelProvider["provider"];
export type PrReviewOnPush = Repository["prReviewOnPush"];
export type PrReviewOnClose = Repository["prReviewOnClose"];
export type ReasoningEffort = Repository["reasoningEffort"];

// Composite / list API types
export type GitProviderRepositoryListResponse = {
    id: number;
    name: string;
    fullName: string;
    description: string | null;
    defaultBranch: string;
    alreadyConnected: boolean;
};

export type RepositorySelectItem = {
    id: number;
    path: string;
    isConnected?: boolean;
};

export type GitHubInstallationOption = {
    type: Extract<RepositoryProvider, "github">;
    githubInstallationId: number;
    label: string;
};

export type AccessOption = {
    type: AccessProvider;
    accessId: number;
    label: string;
    baseUrl: string;
};

export type ProviderOption = GitHubInstallationOption | AccessOption;

export type ModelProviderModelListResponse = {
    models: { id: string }[];
    source: "openai_compatible" | "unavailable";
};

export const userRoleValueList = ["admin", "maintainer", "user"] as const;
export type UserRole = (typeof userRoleValueList)[number];
export type UserRoleUpdateInput = { role: UserRole };

export type UserResponse = Omit<User, "passwordHash">;

export type AuthMeResponse = {
    user: UserResponse | null;
    isAuthEnabled: boolean;
    isRegistrationEnabled: boolean;
    isSetupRequired: boolean;
};

export type InstanceSettingResponse = {
    isAuthEnabled: boolean;
    isRegistrationEnabled: boolean;
    isRerunInterruptedActivity: boolean;
    isWaitForRunningActivityOnShutdown: boolean;
    defaultLanguage: string | null;
    userPrompt: string | null;
};

export type InstanceUserPromptUpdateInput = {
    userPrompt: string | null;
};

export type InstanceSettingUpdateInput = {
    isAuthEnabled: boolean;
    isRegistrationEnabled: boolean;
    isRerunInterruptedActivity: boolean;
    isWaitForRunningActivityOnShutdown: boolean;
    defaultLanguage?: string | null;
};

export type InstanceSettingApplyReviewDefaultInput = {
    applyLanguage?: boolean;
    clearRepositoryPrompt?: boolean;
};

export type InstanceSettingApplyReviewDefaultResponse = {
    updatedCount: number;
};

export type RepositoryBulkUpdatePatch = {
    modelProviderId?: number;
    modelName?: string;
    reasoningEffort?: ReasoningEffort | null;
    language?: string;
    userPrompt?: string | null;
    autoRetry?: boolean;
    maxRetries?: number;
    prEnabled?: boolean;
    prInlineReview?: boolean;
    prReviewOnPush?: PrReviewOnPush;
    prReviewOnTrigger?: boolean;
    prReviewOnReviewer?: boolean | null;
    prIgnoreDraft?: boolean;
    prReplyEnabled?: boolean;
    prMentionOnly?: boolean;
    knowledgeEnabled?: boolean;
    knowledgeSelectionMode?: KnowledgeSelectionMode;
    knowledgeSourceIdList?: number[];
};

export type RepositoryBulkUpdateInput = {
    repositoryIdList: number[];
    patch: RepositoryBulkUpdatePatch;
};

export type RepositoryBulkUpdateResponse = {
    updatedCount: number;
};

export type AuthCredentialInput = {
    email: string;
    password: string;
};

export const apiScopeValueList = [
    "repository:read",
    "repository:write",
    "activity:read",
    "activity:write",
    "model:read",
    "model:write",
    "access:read",
    "access:write",
    "settings:read",
    "settings:write",
    "knowledge:read",
    "knowledge:write",
] as const;

export type ApiScope = (typeof apiScopeValueList)[number];

/** An api token without the hash, which never leaves the server. */
export type ApiTokenResponse = Omit<ApiToken, "tokenHash" | "scopeList"> & {
    scopeList: ApiScope[];
};

export type ApiTokenCreateInput = {
    name: string;
    scopeList: ApiScope[];
    expiresInDay?: number | null;
};
