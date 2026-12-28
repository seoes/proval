import type { AgentTool } from "../../llm/loop.js";
import type { GitChangedFile } from "../../../git-provider/types.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import type { SymbolGraph } from "../../../git-provider/symbol-graph.js";
import { reviewUnitAppendSchema, type ReviewUnit } from "../review/plan.schema.js";

/**
 * maxUnitCount is the unit budget. The planner is told it in the prompt, but a prompt is a
 * request, so the tool enforces it: once the plan is full a further unit is merged into the
 * last one instead of being dropped, so every file the planner placed is still reviewed.
 * references merge the planner's callers with symbolGraph callers by path, so syntax parsing misses are covered.
 */
export function appendReviewUnitTool(
    workspace: Workspace,
    changedFileList: GitChangedFile[],
    reviewUnitList: ReviewUnit[],
    maxUnitCount: number | null = null,
    symbolGraph: SymbolGraph | null = null,
    localRelatedBySourceMap?: Map<string, { path: string; reason: string }[]>,
): AgentTool {
    const changedPathSet = new Set(changedFileList.flatMap((file) => [file.newPath, file.oldPath]).filter(Boolean));
    return {
        name: "append_review_unit",
        description: [
            "Append one review unit (a logical group of related changed files) to the review plan.",
            "Call once per group, only after you understand the workflows and responsibility boundaries involved.",
            "files: exact changed paths from the PR changed file list (repo-root-relative full paths).",
            "description: why these files belong together (workflow, data flow, contracts, responsibility boundaries — no bug hypotheses).",
            "related: { path, reason } entries for files related by meaning, such as data schemas and columns, contracts, config, similar existing patterns, or files that now own logic removed from this unit.",
            "references: { path, reason } entries for files that call, import, or otherwise use code changed in this unit. The server merges them with callers found by syntax parsing.",
            "reason should tell the sub-agent what to verify at that path.",
            "The server rejects files outside the changed file list and related or references paths that do not exist at head. Fix the path and call again when that happens.",
            "IDs are assigned by the server.",
        ].join(" "),
        parameters: reviewUnitAppendSchema.toJSONSchema(),
        execute: async (args) => {
            const parsed = reviewUnitAppendSchema.parse(args);
            const unknownFileList = parsed.files.filter((path) => !changedPathSet.has(path));
            if (unknownFileList.length > 0) {
                throw new Error(`files not in the changed file list: ${unknownFileList.join(", ")}`);
            }
            const missingPathList: string[] = [];
            for (const { path } of [...parsed.related, ...parsed.references]) {
                if (changedPathSet.has(path)) continue;
                await workspace.read(path).catch(() => missingPathList.push(path));
            }
            if (missingPathList.length > 0) {
                throw new Error(
                    `related or references paths not found at head: ${missingPathList.join(", ")}. Only files inside this repository belong in related or references (resolve paths with glob or list_directory). Do not put company knowledge base note paths here, mention them in description instead.`,
                );
            }
            const last = reviewUnitList[reviewUnitList.length - 1];
            const mergeInto = maxUnitCount !== null && last && reviewUnitList.length >= maxUnitCount ? last : null;
            const fileList = mergeInto ? [...new Set([...mergeInto.files, ...parsed.files])] : parsed.files;
            const referenceMap = new Map<string, ReviewUnit["references"][number]>(
                (symbolGraph?.referenceOf(fileList) ?? []).map((item) => [item.path, item]),
            );
            // Only planner entries carry a reason, so a merge keeps them while the graph part is recomputed.
            const plannerReferenceList = [
                ...(mergeInto?.references.flatMap(({ path, reason }) => (reason ? [{ path, reason }] : [])) ?? []),
                ...parsed.references,
            ];
            for (const { path, reason } of plannerReferenceList) {
                if (fileList.includes(path)) continue;
                referenceMap.set(path, {
                    ...(referenceMap.get(path) ?? {
                        path,
                        inPullRequest: changedPathSet.has(path),
                        usageList: [],
                        omittedUsageCount: 0,
                    }),
                    reason,
                });
            }
            const referenceList = [...referenceMap.values()];
            const autoRelatedList = [
                ...fileList.flatMap((filePath) => localRelatedBySourceMap?.get(filePath) ?? []),
                ...(localRelatedBySourceMap?.get("*") ?? []),
            ];
            const relatedList = [...(mergeInto?.related ?? []), ...parsed.related, ...autoRelatedList].filter(
                ({ path }, index, list) =>
                    !referenceMap.has(path) &&
                    !fileList.includes(path) &&
                    list.findIndex((item) => item.path === path) === index,
            );
            if (mergeInto) {
                mergeInto.files = fileList;
                mergeInto.name = `${mergeInto.name} + ${parsed.name}`;
                mergeInto.description = `${mergeInto.description}\n\n${parsed.name}: ${parsed.description}`;
                mergeInto.related = relatedList;
                mergeInto.references = referenceList;
                return {
                    ok: true,
                    merged: true,
                    mergedInto: mergeInto.id,
                    total: reviewUnitList.length,
                    note: `The plan already has ${maxUnitCount} unit(s), the most this review allows, so these files were merged into unit ${mergeInto.id}. Do not append more units.`,
                };
            }
            const unit: ReviewUnit = {
                id: reviewUnitList.length + 1,
                files: parsed.files,
                name: parsed.name,
                description: parsed.description,
                related: relatedList,
                references: referenceList,
            };
            reviewUnitList.push(unit);
            return {
                ok: true,
                appended: { ...unit, references: undefined },
                total: reviewUnitList.length,
            };
        },
    };
}
