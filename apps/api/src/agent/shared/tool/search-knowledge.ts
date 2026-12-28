import z from "zod";
import type { KnowledgeSource } from "@proval/db";
import type { AgentTool } from "../../llm/loop.js";
import { searchKnowledge } from "../../../knowledge/knowledge.service.js";
import { UNTRUSTED_WARNING_TOOL_PROMPT } from "../prompt/untrusted-warning.prompt.js";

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
    deps?: Parameters<typeof searchKnowledge>[3],
): AgentTool {
    return {
        name: "search_knowledge",
        description: [
            "Search the company knowledge base (indexed Obsidian/Wiki markdown notes across configured repositories and directories).",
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
                { sourceName: parsed.data.source_name, limit },
                deps,
            );
            if (resultList.length === 0) {
                return "No matching knowledge notes found. Try broader keywords or call list_knowledge_note to browse available notes.";
            }
            return resultList.map((item) => ({
                sourceName: item.sourceName,
                path: item.path,
                title: item.title,
                snippet: item.snippet,
            }));
        },
    };
}
