import db, { eq, knowledgeSourceTable } from "@proval/db";
import { logError } from "../util/log.js";
import { syncKnowledgeSource } from "./source-sync.service.js";

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

async function tickKnowledgeScheduler(): Promise<void> {
    try {
        const sourceList = await db
            .select()
            .from(knowledgeSourceTable)
            .where(eq(knowledgeSourceTable.enabled, true));
        const nowMs = Date.now();
        for (const source of sourceList) {
            if (source.sourceType === "external_rag") continue;
            if (source.syncIntervalMinute <= 0) continue;
            const intervalMs = source.syncIntervalMinute * 60_000;
            const lastMs = source.lastSyncedAt ? source.lastSyncedAt.getTime() : 0;
            if (lastMs === 0 || nowMs - lastMs >= intervalMs) {
                void syncKnowledgeSource(source.id);
            }
        }
    } catch (error) {
        logError("Knowledge scheduler tick failed", error);
    }
}

export function startKnowledgeScheduler(): void {
    if (schedulerTimer) return;
    schedulerTimer = setInterval(() => {
        void tickKnowledgeScheduler();
    }, 60_000);
}
