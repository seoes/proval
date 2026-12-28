import z from "zod";
import type { KnowledgeSource } from "@proval/db";
import type { AgentTool } from "../../llm/loop.js";
import { getKnowledgeNote } from "../../../knowledge/knowledge.service.js";
import { filterSourceByName } from "../../../knowledge/retriever.js";
import { UNTRUSTED_WARNING_TOOL_PROMPT } from "../prompt/untrusted-warning.prompt.js";

const getKnowledgeNoteInputSchema = z
    .object({
        path: z.string().trim().min(1).describe("Note path returned by search_knowledge, list_knowledge_note, or linkList."),
        source_name: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("Optional exact name of the knowledge source containing the note."),
        heading: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("Optional heading filter to return only matching section chunks from an internal note."),
    })
    .strict();

export function getKnowledgeNoteTool(
    sourceList: KnowledgeSource[],
    maxNoteCharacterCount?: number | null,
    deps?: Parameters<typeof getKnowledgeNote>[2],
): AgentTool {
    return {
        name: "get_knowledge_note",
        description: [
            "Read an internal markdown note from the company knowledge base along with its resolved outgoing links (linkList) and incoming references (backlinkList).",
            "Supports an optional heading filter to read only matching sections.",
            "Not supported for external_rag sources, use search_knowledge for those instead.",
            UNTRUSTED_WARNING_TOOL_PROMPT,
        ].join(" "),
        untrustedResult: true,
        parameters: getKnowledgeNoteInputSchema.toJSONSchema(),
        execute: async (args) => {
            const parsed = getKnowledgeNoteInputSchema.safeParse(args);
            if (!parsed.success) return { error: z.prettifyError(parsed.error) };

            const scopedSourceList = filterSourceByName(sourceList, parsed.data.source_name);
            if (scopedSourceList.length > 0 && scopedSourceList.every((source) => source.sourceType === "external_rag")) {
                return {
                    error: "Full note lookup is only available for internal markdown sources, not external_rag sources. Use search_knowledge instead.",
                };
            }

            const note = getKnowledgeNote(
                sourceList,
                {
                    sourceName: parsed.data.source_name,
                    path: parsed.data.path,
                    heading: parsed.data.heading,
                    maxCharacterCount: maxNoteCharacterCount ?? undefined,
                },
                deps,
            );
            if (!note) {
                return { error: `Knowledge note not found: ${parsed.data.path}` };
            }
            return {
                sourceName: note.sourceName,
                path: note.path,
                title: note.title,
                content: note.content,
                truncated: note.truncated,
                linkList: note.linkList,
                backlinkList: note.backlinkList,
            };
        },
    };
}
