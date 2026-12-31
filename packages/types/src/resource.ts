import type {
    Access,
    AccessInsert,
    ApiToken,
    Artifact,
    GitHubApp,
    GitHubAppInsert,
    GitHubInstallation,
    ModelProvider,
    Repository,
    RepositoryInsert,
    User,
} from "@proval/db/schema";

export function isValidMaxRetries(value: unknown): value is number {
    return value === 1 || value === 2 || value === 3;
}

export type RepositoryResponse = Omit<
    Repository,
    "webhookSecret" | "webhookSigningToken" | "accessToken" | "accessTokenId"
> & {
    lastUsedAt: Date | null;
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
    | "createdAt"
    | "updatedAt"
>;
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

export type ArtifactResponse = Pick<Artifact, "id" | "name" | "body" | "createdAt">;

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
>;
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
export type RepositoryCreateInput = Omit<RepositoryInsert, "id" | "createdAt" | "updatedAt">;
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

export type UserResponse = Omit<User, "passwordHash" | "oidcIssuer" | "oidcSubject"> & {
    hasPassword: boolean;
    hasOidc: boolean;
};

export type AuthMeResponse = {
    user: UserResponse | null;
    isAuthEnabled: boolean;
    isRegistrationEnabled: boolean;
    isSetupRequired: boolean;
    isSsoConfigured: boolean;
    isSsoRequired: boolean;
};

export type InstanceSettingResponse = {
    isAuthEnabled: boolean;
    isRegistrationEnabled: boolean;
    isRerunInterruptedActivity: boolean;
    isWaitForRunningActivityOnShutdown: boolean;
    userPrompt: string | null;
    oidcIssuer: string | null;
    oidcClientId: string | null;
    hasOidcClientSecret: boolean;
    oidcScopes: string;
    isSsoRequired: boolean;
    isSsoRegistrationEnabled: boolean;
};

export type InstanceUserPromptUpdateInput = {
    userPrompt: string | null;
};

export type InstanceSettingUpdateInput = {
    isAuthEnabled: boolean;
    isRegistrationEnabled: boolean;
    isRerunInterruptedActivity: boolean;
    isWaitForRunningActivityOnShutdown: boolean;
};

/** Saved only after the admin signs in with it, so a wrong value never replaces a working one. */
export type OidcSettingInput = {
    oidcIssuer: string;
    oidcClientId: string;
    /** Omitted or empty keeps the stored secret. */
    oidcClientSecret?: string;
    oidcScopes?: string;
};

export type SsoOptionUpdateInput = {
    isSsoRequired: boolean;
    isSsoRegistrationEnabled: boolean;
};

export type RecoveryInput = {
    email: string;
    password: string;
    recoveryKey: string;
};

export type RecoveryKeyResponse = {
    recoveryKey: string;
};

/** The SSO callback redirects with one of these codes so no provider detail reaches the URL. */
export const oidcLoginErrorMessage = {
    oidc_unavailable: "SSO is not available right now.",
    oidc_invalid_state: "The sign in attempt expired or was not started here. Please try again.",
    oidc_email_required: "Your identity provider did not share an email address.",
    oidc_email_unverified: "Your email address is not verified by your identity provider.",
    oidc_account_conflict: "This SSO account is already connected to another Proval user.",
    oidc_admin_link_required: "Admins connect SSO from Settings after signing in to Proval.",
    oidc_not_registered: "No Proval account matches. Ask an admin to allow new users through SSO.",
    oidc_failed: "SSO failed. Please try again or contact an admin.",
} as const;
export type OidcLoginErrorCode = keyof typeof oidcLoginErrorMessage;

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
