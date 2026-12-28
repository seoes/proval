import type { KnowledgeNote, KnowledgeSource, KnowledgeSourceInsert, Repository } from "@proval/db/schema";

export type KnowledgeSourceType = KnowledgeSource["sourceType"];
export type KnowledgeSyncStatus = KnowledgeSource["lastSyncStatus"];
export type KnowledgeSelectionMode = Repository["knowledgeSelectionMode"];
export type KnowledgeWorkflow = "pr_review" | "issue_open" | "reply";

export type KnowledgeSourceResponse = KnowledgeSource;

export type KnowledgeSourceCreateInput = Omit<
    KnowledgeSourceInsert,
    | "id"
    | "lastSyncedAt"
    | "lastSyncSha"
    | "lastSyncStatus"
    | "lastSyncError"
    | "noteCount"
    | "createdAt"
    | "updatedAt"
>;

export type KnowledgeSourceUpdateInput = Partial<KnowledgeSourceCreateInput>;

export type KnowledgeSyncResultResponse = {
    sourceId: number;
    status: "completed" | "failed";
    unchanged: boolean;
    headSha: string | null;
    addedCount: number;
    updatedCount: number;
    removedCount: number;
    noteCount: number;
    error: string | null;
};

export type KnowledgeNoteSummaryResponse = Pick<KnowledgeNote, "id" | "sourceId" | "path" | "title"> & {
    sourceName: string;
};

export type KnowledgeNoteDetailResponse = {
    noteId: number;
    sourceId: number;
    sourceName: string;
    path: string;
    title: string;
    content: string;
    truncated: boolean;
    linkList: string[];
    backlinkList: string[];
};

export type KnowledgeSearchResultResponse = {
    noteId: number;
    sourceId: number;
    sourceName: string;
    path: string;
    title: string;
    snippet: string;
    score: number;
};
