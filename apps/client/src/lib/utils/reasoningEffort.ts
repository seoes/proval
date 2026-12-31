import fetchApi from "$lib/utils";
import type { ModelProviderResponse } from "@proval/types";

/** Values the OAuth APIs accept. The server sends the chosen value as is. */
export const oauthReasoningEffortRecord: Partial<Record<ModelProviderResponse["authMethod"], string[]>> = {
    xai_oauth: ["low", "medium", "high", "xhigh"],
    openai_oauth: ["minimal", "low", "medium", "high", "xhigh"],
};

/** The full list is offered only when the catalog has no effort list for the model. */
export function reasoningEffortOptionList(
    authMethod: ModelProviderResponse["authMethod"] | undefined,
    catalogList: string[] | null,
): { value: string; label: string }[] {
    const oauthList = authMethod && oauthReasoningEffortRecord[authMethod];
    return [
        { value: "", label: "Default" },
        ...(catalogList ?? ["none", "minimal", "low", "medium", "high", "xhigh", "max"])
            .filter((value) => !oauthList || oauthList.includes(value))
            .map((value) => ({ value, label: value })),
    ];
}

/** Null when the catalog does not know the model or cannot be reached. */
export async function loadCatalogReasoningEffort(modelId: string): Promise<string[] | null> {
    try {
        const response = await fetchApi(`/catalog/model?id=${encodeURIComponent(modelId)}`);
        if (!response.ok) return null;
        const body = (await response.json()) as { reasoningEffort?: unknown };
        if (!Array.isArray(body.reasoningEffort)) return null;
        const effortList = body.reasoningEffort.filter((value): value is string => typeof value === "string");
        return effortList.length > 0 ? effortList : null;
    } catch {
        return null;
    }
}
