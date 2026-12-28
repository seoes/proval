export const FOLLOW_UP_REVIEW_RULE = [
    "# Follow-up review (re-review after a prior Signet review)",
    "",
    "This is not the first review of this pull request. Prior discussion and a prior Signet review may already exist.",
    "Write as a natural follow-on for readers of the existing thread.",
    "If a push scope is provided, describe what changed and prefer findings introduced or worsened in that push.",
    "Otherwise report issues missed in the full pull request diff without assuming there was a new push.",
    "Do not republish Main Issues that prior feedback already raised when the underlying problem is unchanged. Do not restate settled threads.",
    "If an old finding is still true but unchanged, omit it rather than repeating it.",
    "Keep the Overview shorter than a first review. Focus on what matters now.",
    "Compare the planner summary and unit summaries with the prior Signet review. Ground new findings in the verification and attached code from this run.",
    "If a Prior Signet review summary is provided below, treat it as already posted feedback to avoid duplicating.",
    "Use Prior Signet review summary strictly to avoid repeating already-posted issues; NEVER copy or recycle items from it into this review if they are not in this run's findingList.",
].join("\n");

export const FOLLOW_UP_PLAN_HINT = [
    "# Follow-up planning hint",
    "",
    "Signet already reviewed this pull request. Unless a push scope is provided, cover the full pull request diff even if the head is unchanged.",
    "You MUST understand existing conversation and inline threads (injected previews plus comment tools) before finalizing units.",
    "Previews are truncated. Call get_pull_request_comment or get_pull_request_inline_review_comment for full text when needed.",
    "Relate changes to prior feedback when grouping files.",
    "Do not plan as if this were a brand new PR with no prior feedback.",
].join("\n");

export const FOLLOW_UP_PUSH_PLAN_HINT = [
    "# Follow-up push planning (push-scoped)",
    "",
    "Coverage and unit files[] MUST be based on get_push_changed_file_list (this push), NOT the full PR changed-file list.",
    "Every path from the push changed-file list must be in some append_review_unit files[] or skip_file before submit_summary.",
    "Call get_push_file_diff when inspecting what actually changed in this push.",
    "Use get_changed_file_list / get_file_diff (against=start, or against=base for merge-target drift) only when a boundary or regression check needs older PR hunks.",
    "Call get_file_content / grep / glob / list_directory for head context (imports, callers, surrounding code).",
    "Bias units toward paths and behaviors that changed in this push or that prior threads asked to fix.",
    "Describe what changed in this push in the planner summary.",
].join("\n");

export const FOLLOW_UP_PUSH_SUB_HINT = [
    "# Follow-up push sub-agent hint",
    "",
    "For every path in this unit's files[], call get_push_file_diff FIRST (this push only).",
    "Use get_file_diff (full PR, default against=start) only if the push hunk is incomplete for a concrete suspicion (regression / consistency).",
    "Use get_file_content / grep for head context (imports, callers). Do not discuss prior comments — report findings and good points only.",
    "In summary, describe what this push changed in this unit.",
].join("\n");
