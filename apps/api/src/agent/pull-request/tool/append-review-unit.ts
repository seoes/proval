import type { AgentTool } from "../../llm/loop.js";
import type { GitChangedFile } from "../../../git-provider/types.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import { reviewUnitAppendSchema, type ReviewUnit } from "../review/plan.schema.js";

/**
 * maxUnitCount is the unit budget. The planner is told it in the prompt, but a prompt is a
 * request, so the tool enforces it: once the plan is full a further unit is merged into the
 * last one instead of being dropped, so every file the planner placed is still reviewed.
 */
export function appendReviewUnitTool(
    workspace: Workspace,
    changedFileList: GitChangedFile[],
    reviewUnitList: ReviewUnit[],
    maxUnitCount: number | null = null,
): AgentTool {
    const changedPathSet = new Set(changedFileList.flatMap((file) => [file.newPath, file.oldPath]).filter(Boolean));
    return {
        name: "append_review_unit",
        description: [
            "Append one review unit (a logical group of related changed files) to the review plan.",
            "Call once per group, only after you understand the workflows and responsibility boundaries involved.",
            "files: exact changed paths from the PR changed file list (repo-root-relative full paths).",
            "description: why these files belong together (workflow, data flow, contracts, responsibility boundaries — no bug hypotheses).",
            "references: { path, reason } entries for context beyond this unit's files[] (unchanged repo files or changed files from other units).",
            "Include references whenever the unit is incomplete without neighboring call sites, shared contracts, or files that may now own logic removed from this unit — a direct import is not required if runtime flow connects them.",
            "reason should tell the sub-agent what to verify at that path.",
            "The server rejects files outside the changed file list and reference paths that do not exist at head. Fix the path and call again when that happens.",
            "IDs are assigned by the server.",
        ].join(" "),
        parameters: reviewUnitAppendSchema.toJSONSchema(),
        execute: async (args) => {
            const parsed = reviewUnitAppendSchema.parse(args);
            const unknownFileList = parsed.files.filter((path) => !changedPathSet.has(path));
            if (unknownFileList.length > 0) {
                throw new Error(`files not in the changed file list: ${unknownFileList.join(", ")}`);
            }
            const missingReferenceList: string[] = [];
            for (const { path } of parsed.references) {
                if (changedPathSet.has(path)) continue;
                await workspace.read(path).catch(() => missingReferenceList.push(path));
            }
            if (missingReferenceList.length > 0) {
                throw new Error(
                    `reference paths not found at head: ${missingReferenceList.join(", ")}. Use full repo-root paths resolved with glob or list_directory.`,
                );
            }
            const last = reviewUnitList[reviewUnitList.length - 1];
            if (maxUnitCount !== null && last && reviewUnitList.length >= maxUnitCount) {
                last.files = [...new Set([...last.files, ...parsed.files])];
                last.name = `${last.name} + ${parsed.name}`;
                last.description = `${last.description}\n\n${parsed.name}: ${parsed.description}`;
                const seen = new Set(last.references.map((reference) => reference.path));
                last.references = [...last.references, ...parsed.references.filter((r) => !seen.has(r.path))];
                return {
                    ok: true,
                    merged: true,
                    mergedInto: last.id,
                    total: reviewUnitList.length,
                    note: `The plan already has ${maxUnitCount} unit(s), the most this review allows, so these files were merged into unit ${last.id}. Do not append more units.`,
                };
            }
            const unit: ReviewUnit = {
                id: reviewUnitList.length + 1,
                files: parsed.files,
                name: parsed.name,
                description: parsed.description,
                references: parsed.references,
            };
            reviewUnitList.push(unit);
            return {
                ok: true,
                appended: unit,
                total: reviewUnitList.length,
            };
        },
    };
}
