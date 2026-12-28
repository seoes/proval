import z from "zod";
import type { KnowledgeSource } from "@proval/db";
import type { KnowledgeWorkflow } from "@proval/types";
import type { AgentTool } from "../../llm/loop.js";
import { searchKnowledge } from "../../../knowledge/knowledge.service.js";
import { filterSourceByName } from "../../../knowledge/retriever.js";
import { UNTRUSTED_WARNING_TOOL_PROMPT } from "../prompt/untrusted-warning.prompt.js";

const MAX_TOOL_CHUNK_CHARACTER_COUNT = 2400;

function capChunkContent(content: string, maxCharCount: number = MAX_TOOL_CHUNK_CHARACTER_COUNT): string {
    if (maxCharCount <= 0) return "";
    if (content.length <= maxCharCount) return content;
    const suffix = "\n... (truncated)";
    if (maxCharCount <= suffix.length) return content.slice(0, maxCharCount);
    return `${content.slice(0, maxCharCount - suffix.length)}${suffix}`;
}

const searchKnowledgeInputSchema = z
    .object({
        query: z.string().trim().min(1).describe("Keywords, endpoint path, field name, or symbol to search."),
        source_name: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("Optional exact name of a configured knowledge source to filter results."),
        limit: z.coerce.number().int().min(1).max(30).optional().describe("Maximum number of results to return."),
    })
    .strict();

export function searchKnowledgeTool(
    sourceList: KnowledgeSource[],
    maxSearchResultCount?: number | null,
    context?: { repositoryPath?: string | null; workflow?: KnowledgeWorkflow },
    deps?: Parameters<typeof searchKnowledge>[3],
): AgentTool {
    const sourceById = new Map(sourceList.map((source) => [source.id, source]));
    return {
        name: "search_knowledge",
        description: [
            "Search the company knowledge base across indexed markdown notes and external RAG sources.",
            "Returns ranked chunks with headingPath, content capped at 2400 characters, sourceType, linkList, and url.",
            "Use this to check cross project endpoints, integration tokens, auth contracts, payload schemas, and architectural rules.",
            UNTRUSTED_WARNING_TOOL_PROMPT,
        ].join(" "),
        untrustedResult: true,
        parameters: searchKnowledgeInputSchema.toJSONSchema(),
        execute: async (args) => {
            const parsed = searchKnowledgeInputSchema.safeParse(args);
            if (!parsed.success) return { error: z.prettifyError(parsed.error) };

            const limit =
                parsed.data.limit ?? (maxSearchResultCount != null ? maxSearchResultCount : undefined);
            const resultList = await searchKnowledge(
                sourceList,
                parsed.data.query,
                {
                    sourceName: parsed.data.source_name,
                    limit,
                    repositoryPath: context?.repositoryPath ?? undefined,
                    workflow: context?.workflow,
                    fetchImpl: deps?.fetchImpl,
                },
                deps,
            );
            if (resultList.length === 0) {
                const scopedSourceList = filterSourceByName(sourceList, parsed.data.source_name);
                const hasInternalSource = scopedSourceList.some((source) => source.sourceType !== "external_rag");
                return hasInternalSource
                    ? "No matching knowledge chunks found. Try broader keywords or call list_knowledge_note to browse available internal notes."
                    : "No matching knowledge chunks found. Try broader keywords.";
            }
            return resultList.map((item) => {
                const source = sourceById.get(item.sourceId);
                const contentLimit = Math.min(
                    MAX_TOOL_CHUNK_CHARACTER_COUNT,
                    source?.maxNoteCharacterCount ?? MAX_TOOL_CHUNK_CHARACTER_COUNT,
                );
                return {
                    sourceName: item.sourceName,
                    sourceType: item.sourceType,
                    path: item.path,
                    title: item.title,
                    headingPath: item.headingPath,
                    content: capChunkContent(item.content, contentLimit),
                    matchType: item.matchType,
                    linkList: item.linkList,
                    url: item.url,
                };
            });
        },
    };
}
