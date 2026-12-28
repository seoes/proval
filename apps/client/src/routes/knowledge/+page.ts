import fetchApi from "$lib/utils";
import type {
    AccessResponse,
    GitHubAppResponse,
    GitHubInstallationOption,
    GitHubInstallationResponse,
    KnowledgeEngineResponse,
    KnowledgeSourceResponse,
    ModelProviderResponse,
    ProviderOption,
} from "@proval/types";
import type { PageLoad } from "./$types";

export const ssr = false;

const defaultKnowledgeEngine: KnowledgeEngineResponse = {
    id: 1,
    mode: "fts",
    connectionType: "model_provider",
    modelProviderId: null,
    customBaseUrl: null,
    embeddingModel: null,
    embeddingDimension: null,
    indexedModel: null,
    indexedDimension: null,
    indexedConfigHash: null,
    timeoutSecond: 30,
    batchSize: 32,
    reindexStatus: "idle",
    reindexError: null,
    lastReindexedAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    hasCustomApiKey: false,
    totalChunkCount: 0,
    embeddedChunkCount: 0,
    needsReindex: false,
    warningMessage: null,
};

export const load: PageLoad = async () => {
    const [engineRes, modelProviderRes, sourceRes, accessRes, appRes] = await Promise.all([
        fetchApi("/knowledge/engine"),
        fetchApi("/model-provider"),
        fetchApi("/knowledge/source"),
        fetchApi("/access"),
        fetchApi("/github/app"),
    ]);

    const engine: KnowledgeEngineResponse = engineRes.ok
        ? ((await engineRes.json()) as KnowledgeEngineResponse)
        : defaultKnowledgeEngine;
    const modelProviderList: ModelProviderResponse[] = modelProviderRes.ok
        ? ((await modelProviderRes.json()) as ModelProviderResponse[])
        : [];
    const sourceList: KnowledgeSourceResponse[] = sourceRes.ok
        ? ((await sourceRes.json()) as KnowledgeSourceResponse[])
        : [];
    const accessList: AccessResponse[] = accessRes.ok ? ((await accessRes.json()) as AccessResponse[]) : [];
    const appList: GitHubAppResponse[] = appRes.ok ? ((await appRes.json()) as GitHubAppResponse[]) : [];
    const app = appList.length > 0 ? appList[0] : null;

    let installationList: GitHubInstallationResponse[] = [];
    if (app) {
        const installationRes = await fetchApi(`/github/app/${app.id}/installation`);
        installationList = installationRes.ok
            ? ((await installationRes.json()) as GitHubInstallationResponse[])
            : [];
    }

    const providerOptionList: ProviderOption[] = [
        ...accessList.map((access) => ({
            type: access.provider,
            accessId: access.id,
            label: access.name,
            baseUrl: access.baseUrl,
        })),
        ...installationList.map(
            (installation): GitHubInstallationOption => ({
                type: "github",
                githubInstallationId: installation.id,
                label: installation.accountName,
            }),
        ),
    ];

    return {
        engine,
        modelProviderList,
        sourceList,
        providerOptionList,
    };
};
