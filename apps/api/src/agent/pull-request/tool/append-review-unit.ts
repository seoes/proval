import type { AgentTool } from "../../llm/loop.js";
import type { GitChangedFile } from "../../../git-provider/types.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import type { SymbolGraph } from "../../../git-provider/symbol-graph.js";
import { reviewUnitAppendSchema, type ReviewUnit } from "../review/plan.schema.js";

/**
 * maxUnitCount is the unit budget. The planner is told it in the prompt, but a prompt is a
 * request, so the tool enforces it: once the plan is full a further unit is merged into the
 * last one instead of being dropped, so every file the planner placed is still reviewed.
 * references come from symbolGraph, so the planner only chooses related files by meaning.
 */
export function appendReviewUnitTool(
    workspace: Workspace,
    changedFileList: GitChangedFile[],
    reviewUnitList: ReviewUnit[],
    maxUnitCount: number | null = null,
    symbolGraph: SymbolGraph | null = null,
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
            "reason should tell the sub-agent what to verify at that path.",
            "Do not add files only because they use a changed definition. The server adds those as references from the symbol graph and lists them in the result.",
            "The server rejects files outside the changed file list and related paths that do not exist at head. Fix the path and call again when that happens.",
            "IDs are assigned by the server.",
        ].join(" "),
        parameters: reviewUnitAppendSchema.toJSONSchema(),
        execute: async (args) => {
            const parsed = reviewUnitAppendSchema.parse(args);
            const unknownFileList = parsed.files.filter((path) => !changedPathSet.has(path));
            if (unknownFileList.length > 0) {
                throw new Error(`files not in the changed file list: ${unknownFileList.join(", ")}`);
            }
            const missingRelatedList: string[] = [];
            for (const { path } of parsed.related) {
                if (changedPathSet.has(path)) continue;
                await workspace.read(path).catch(() => missingRelatedList.push(path));
            }
            if (missingRelatedList.length > 0) {
                throw new Error(
                    `related paths not found at head: ${missingRelatedList.join(", ")}. Use full repo-root paths resolved with glob or list_directory.`,
                );
            }
            const last = reviewUnitList[reviewUnitList.length - 1];
            const mergeInto = maxUnitCount !== null && last && reviewUnitList.length >= maxUnitCount ? last : null;
            const fileList = mergeInto ? [...new Set([...mergeInto.files, ...parsed.files])] : parsed.files;
            const { referenceList, omittedFileCount } = symbolGraph?.referenceOf(fileList) ?? {
                referenceList: [],
                omittedFileCount: 0,
            };
            // The planner sees only the paths, the sub-agent gets the full references.
            const referenceResult = {
                referencePathList: referenceList.map((reference) => reference.path),
                ...(omittedFileCount > 0
                    ? { referenceNote: `${omittedFileCount} more referencing file(s) were left out of references.` }
                    : {}),
            };
            if (mergeInto) {
                mergeInto.files = fileList;
                mergeInto.name = `${mergeInto.name} + ${parsed.name}`;
                mergeInto.description = `${mergeInto.description}\n\n${parsed.name}: ${parsed.description}`;
                const seen = new Set(mergeInto.related.map((related) => related.path));
                mergeInto.related = [...mergeInto.related, ...parsed.related.filter((r) => !seen.has(r.path))];
                mergeInto.references = referenceList;
                return {
                    ok: true,
                    merged: true,
                    mergedInto: mergeInto.id,
                    total: reviewUnitList.length,
                    ...referenceResult,
                    note: `The plan already has ${maxUnitCount} unit(s), the most this review allows, so these files were merged into unit ${mergeInto.id}. Do not append more units.`,
                };
            }
            const unit: ReviewUnit = {
                id: reviewUnitList.length + 1,
                files: parsed.files,
                name: parsed.name,
                description: parsed.description,
                related: parsed.related,
                references: referenceList,
            };
            reviewUnitList.push(unit);
            return {
                ok: true,
                appended: { ...unit, references: undefined },
                total: reviewUnitList.length,
                ...referenceResult,
            };
        },
    };
}
