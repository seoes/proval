import type { AgentTool } from "../../llm/loop.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import {
    REVIEW_HANDOFF_RELATED_CODE_MAX_LINES,
    reviewHandoffInputSchema,
    type AttachedReviewHandoffFinding,
    type ReviewHandoff,
} from "../review/handoff.schema.js";
import type { ReviewUnit } from "../review/plan.schema.js";
import { resolveDiffPosition } from "./diff-position.js";
import { isGeneratedPath } from "../triage/rules.js";

const NON_CODE_PATH_PATTERN =
    /\.(?:md|mdx|txt|json|ya?ml|toml|lock|example|sample|template|svg|png|jpg|jpeg|gif|ico|webp|pdf|css|scss|html)$/i;

function normalizeReadPath(rawPath: string): string {
    return rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

function isSourceCodePath(filePath: string): boolean {
    if (isGeneratedPath(filePath)) return false;
    const normalized = normalizeReadPath(filePath);
    const baseName = normalized.split("/").pop() ?? normalized;
    if (
        baseName.startsWith(".env") ||
        baseName === ".gitignore" ||
        baseName === ".dockerignore" ||
        baseName === "LICENSE"
    ) {
        return false;
    }
    return !NON_CODE_PATH_PATTERN.test(baseName);
}

export function submitReviewHandoffTool(
    workspace: Workspace,
    reviewHandoffList: ReviewHandoff[],
    reviewUnit: ReviewUnit,
    options?: {
        getReadPathSet?: () => Set<string>;
        requiredKnowledgePathList?: string[];
        getReadKnowledgePathSet?: () => Set<string>;
    },
): AgentTool {
    let unreadReminderSent = false;
    return {
        name: "submit_review_handoff",
        description: [
            "Submit this review unit's handoff for the writing agent.",
            "Call exactly once when Phase B is done.",
            "summary is required and describes what this unit's change does, without judging it.",
            "findingList and goodPointList may be empty arrays when there are no findings or good points.",
            "Do not use comment or approval tools.",
            "Do not put the handoff in your final assistant message.",
            "A second call for the same unit replaces the previous submission.",
            "Each finding needs an inline position from the PR diff hunk and a verification summary.",
            "relatedCodeList takes path and line ranges only. The server attaches the code, so do not paste code.",
            `The server rejects positions outside the PR diff hunk, related code paths that do not exist, and ranges over ${REVIEW_HANDOFF_RELATED_CODE_MAX_LINES} lines.`,
        ].join(" "),
        parameters: reviewHandoffInputSchema.toJSONSchema(),
        execute: async (args) => {
            if (!unreadReminderSent && (options?.getReadPathSet || options?.requiredKnowledgePathList?.length)) {
                const missingReadPathList: string[] = [];
                if (options.getReadPathSet) {
                    const rawReadPathSet = options.getReadPathSet();
                    const readPathSet = new Set([...rawReadPathSet].map(normalizeReadPath));
                    const candidatePathSet = new Set([
                        ...reviewUnit.files.filter(isSourceCodePath).slice(0, 5),
                        ...reviewUnit.related.map((item) => item.path).slice(0, 4),
                    ]);
                    for (const candidatePath of candidatePathSet) {
                        const normalized = normalizeReadPath(candidatePath);
                        if (readPathSet.has(normalized)) continue;
                        const exists = await workspace
                            .read(candidatePath)
                            .then(() => true)
                            .catch(() => false);
                        if (exists) missingReadPathList.push(candidatePath);
                    }
                }

                const missingKnowledgePathList: string[] = [];
                if (options.requiredKnowledgePathList?.length) {
                    const readKnowledgePathList = [...(options.getReadKnowledgePathSet?.() ?? new Set<string>())].map(
                        (p) => normalizeReadPath(p).toLowerCase(),
                    );
                    for (const notePath of options.requiredKnowledgePathList.slice(0, 2)) {
                        const normalizedNote = normalizeReadPath(notePath).toLowerCase();
                        const wasRead = readKnowledgePathList.some(
                            (readPath) =>
                                readPath === normalizedNote ||
                                normalizedNote.endsWith(`/${readPath}`) ||
                                readPath.endsWith(`/${normalizedNote}`),
                        );
                        if (!wasRead) missingKnowledgePathList.push(notePath);
                    }
                }

                if (missingReadPathList.length > 0 || missingKnowledgePathList.length > 0) {
                    unreadReminderSent = true;
                    const partList: string[] = [];
                    if (missingReadPathList.length > 0) {
                        partList.push(`call get_file_content on unread code/related files (${missingReadPathList.join(", ")})`);
                    }
                    if (missingKnowledgePathList.length > 0) {
                        partList.push(
                            `call get_knowledge_note on unread pre-fetched knowledge notes (${missingKnowledgePathList.join(", ")})`,
                        );
                    }
                    throw new Error(
                        `Before finalizing submit_review_handoff: ${partList.join(" and ")} to verify surrounding logic, helpers, defaults, and cross-service contracts. Then call submit_review_handoff again.`,
                    );
                }
            }

            const parsed = reviewHandoffInputSchema.parse(args);
            const attachedFindingList: AttachedReviewHandoffFinding[] = [];

            for (const [index, finding] of parsed.findingList.entries()) {
                const resolved = await resolveDiffPosition(workspace, finding.position);
                if ("error" in resolved) {
                    throw new Error(`findingList[${index}].position: ${resolved.error}`);
                }

                const relatedCodeList: AttachedReviewHandoffFinding["relatedCodeList"] = [];
                for (const [relatedIndex, related] of finding.relatedCodeList.entries()) {
                    const startLine = related.startLine ?? related.endLine;
                    const endLine = related.endLine ?? related.startLine;
                    if (startLine === undefined || endLine === undefined) {
                        throw new Error(
                            `findingList[${index}].relatedCodeList[${relatedIndex}]: Either startLine or endLine is required.`,
                        );
                    }
                    if (endLine < startLine) {
                        throw new Error(
                            `findingList[${index}].relatedCodeList[${relatedIndex}]: endLine must be >= startLine.`,
                        );
                    }
                    const rangeSize = endLine - startLine + 1;
                    if (rangeSize > REVIEW_HANDOFF_RELATED_CODE_MAX_LINES) {
                        throw new Error(
                            `findingList[${index}].relatedCodeList[${relatedIndex}]: range ${startLine}-${endLine} exceeds ${REVIEW_HANDOFF_RELATED_CODE_MAX_LINES} lines.`,
                        );
                    }
                    let content: string;
                    try {
                        content = await workspace.read(related.path);
                    } catch (error) {
                        const message = error instanceof Error ? error.message : String(error);
                        throw new Error(`findingList[${index}].relatedCodeList[${relatedIndex}]: ${message}`);
                    }
                    const lineList = content.replace(/\r?\n$/, "").split(/\r?\n/);
                    if (endLine > lineList.length) {
                        throw new Error(
                            `findingList[${index}].relatedCodeList[${relatedIndex}]: endLine ${endLine} exceeds ${related.path} (${lineList.length} lines).`,
                        );
                    }
                    relatedCodeList.push({
                        path: related.path,
                        startLine,
                        endLine,
                        reason: related.reason,
                        code: lineList
                            .slice(startLine - 1, endLine)
                            .map((line, offset) => `${startLine + offset} ${line}`)
                            .join("\n"),
                    });
                }

                const canonicalPosition =
                    "start" in finding.position
                        ? finding.position.end
                            ? {
                                  oldPath: resolved.oldPath,
                                  newPath: resolved.newPath,
                                  start: finding.position.start,
                                  end: finding.position.end,
                              }
                            : {
                                  oldPath: resolved.oldPath,
                                  newPath: resolved.newPath,
                                  ...(resolved.start.type === "new"
                                      ? { newLine: resolved.start.newLine }
                                      : { oldLine: resolved.start.oldLine }),
                              }
                        : {
                              oldPath: resolved.oldPath,
                              newPath: resolved.newPath,
                              ...(resolved.start.type === "new"
                                  ? { newLine: resolved.start.newLine }
                                  : { oldLine: resolved.start.oldLine }),
                          };

                attachedFindingList.push({
                    ...finding,
                    position: canonicalPosition,
                    id: `f-${reviewUnit.id}-${index + 1}`,
                    excerpt: resolved.excerpt,
                    relatedCodeList,
                });
            }

            const submitted: ReviewHandoff = {
                unitId: reviewUnit.id,
                unitName: reviewUnit.name,
                files: reviewUnit.files,
                summary: parsed.summary,
                findingList: attachedFindingList,
                goodPointList: parsed.goodPointList,
                ruledOut: parsed.ruledOut,
            };

            const existingIndex = reviewHandoffList.findIndex((item) => item.unitId === reviewUnit.id);
            if (existingIndex >= 0) {
                reviewHandoffList[existingIndex] = submitted;
            } else {
                reviewHandoffList.push(submitted);
            }

            return {
                ok: true,
                submitted,
                total: reviewHandoffList.length,
            };
        },
    };
}
