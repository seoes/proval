import fetchApi from "$lib/utils";
import type { KnowledgeSourceResponse, ModelProviderResponse, RepositoryResponse } from "@proval/types";
import type { PageLoad } from "./$types";

export const ssr = false;

export const load: PageLoad = async () => {
    const [repoRes, modelRes, knowledgeRes] = await Promise.all([
        fetchApi("/repository"),
        fetchApi("/model-provider"),
        fetchApi("/knowledge/source"),
    ]);

    const repositoryList: RepositoryResponse[] = repoRes.ok ? await repoRes.json() : [];
    const modelList: ModelProviderResponse[] = modelRes.ok ? await modelRes.json() : [];
    const knowledgeSourceList: KnowledgeSourceResponse[] = knowledgeRes.ok ? await knowledgeRes.json() : [];

    return {
        repositoryList,
        modelList,
        knowledgeSourceList,
    };
};
