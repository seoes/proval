import z from "zod";
import type { KnowledgeSource } from "@proval/db";
import type { AgentTool } from "../../llm/loop.js";
import { listKnowledgeNote } from "../../../knowledge/knowledge.service.js";
import { filterSourceByName } from "../../../knowledge/retriever.js";
import { UNTRUSTED_WARNING_TOOL_PROMPT } from "../prompt/untrusted-warning.prompt.js";

const listKnowledgeNoteInputSchema = z
    .object({
        source_name: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("Optional exact name of a configured knowledge source."),
        prefix: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("Optional directory prefix filter, e.g. 'obsidian/domains/licenses'."),
    })
    .strict();

export function listKnowledgeNoteTool(
    sourceList: KnowledgeSource[],
    deps?: Parameters<typeof listKnowledgeNote>[2],
): AgentTool {
    return {
        name: "list_knowledge_note",
        description: [
            "List indexed internal markdown notes in the company knowledge base, optionally filtered by source_name or path prefix.",
            "Not supported for external_rag sources, use search_knowledge for those instead.",
            UNTRUSTED_WARNING_TOOL_PROMPT,
        ].join(" "),
        untrustedResult: true,
        parameters: listKnowledgeNoteInputSchema.toJSONSchema(),
        execute: async (args) => {
            const parsed = listKnowledgeNoteInputSchema.safeParse(args);
            if (!parsed.success) return { error: z.prettifyError(parsed.error) };

            const scopedSourceList = filterSourceByName(sourceList, parsed.data.source_name);
            if (scopedSourceList.length > 0 && scopedSourceList.every((source) => source.sourceType === "external_rag")) {
                return "Listing notes is only available for internal markdown sources, not external_rag sources. Use search_knowledge instead.";
            }

            const noteList = listKnowledgeNote(
                sourceList,
                { sourceName: parsed.data.source_name, prefix: parsed.data.prefix },
                deps,
            );
            if (noteList.length === 0) {
                return "No indexed knowledge notes matched the given filter.";
            }
            return noteList.map((note) => ({
                sourceName: note.sourceName,
                path: note.path,
                title: note.title,
            }));
        },
    };
}
