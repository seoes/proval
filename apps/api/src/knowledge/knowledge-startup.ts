import type Database from "bun:sqlite";
import db, { ensureKnowledgeChunkFtsTable } from "@proval/db";
import { chunkMarkdownNote } from "./chunker.js";

type LegacyNoteRow = {
    id: number;
    source_id: number;
    path: string;
    title: string;
    content: string;
};

export function initializeKnowledgeStartup(
    deps: { dbInstance?: typeof db; sqliteClient?: Database } = {},
): { backfilledNoteCount: number; resetReindexCount: number } {
    const dbInstance = deps.dbInstance ?? db;
    const sqliteClient = deps.sqliteClient ?? dbInstance.$client;

    ensureKnowledgeChunkFtsTable(sqliteClient);

    let backfilledNoteCount = 0;
    let resetReindexCount = 0;
    const nowUnix = Math.floor(Date.now() / 1000);

    const runStartup = sqliteClient.transaction(() => {
        const noteRowList = sqliteClient
            .query(
                `SELECT n.id, n.source_id, n.path, n.title, n.content
                 FROM knowledge_note n
                 WHERE NOT EXISTS (
                     SELECT 1 FROM knowledge_chunk c WHERE c.note_id = n.id
                 )
                 ORDER BY n.id ASC`,
            )
            .all() as LegacyNoteRow[];

        const insertChunkStmt = sqliteClient.query(
            `INSERT INTO knowledge_chunk (
                note_id,
                source_id,
                chunk_index,
                heading_path,
                content,
                content_hash,
                created_at,
                updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id`,
        );
        const insertChunkFtsStmt = sqliteClient.query(
            `INSERT INTO knowledge_chunk_fts (
                chunk_id,
                note_id,
                source_id,
                title,
                heading_path,
                path,
                content
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        );

        for (const note of noteRowList) {
            const chunkDraftList = chunkMarkdownNote(note.path, note.title, note.content);
            if (chunkDraftList.length === 0) continue;

            for (const chunk of chunkDraftList) {
                const insertedChunk = insertChunkStmt.get(
                    note.id,
                    note.source_id,
                    chunk.chunkIndex,
                    chunk.headingPath,
                    chunk.content,
                    chunk.contentHash,
                    nowUnix,
                    nowUnix,
                ) as { id: number };
                insertChunkFtsStmt.run(
                    insertedChunk.id,
                    note.id,
                    note.source_id,
                    note.title,
                    chunk.headingPath,
                    note.path,
                    chunk.content,
                );
            }
            backfilledNoteCount += 1;
        }

        sqliteClient.run("DROP TABLE IF EXISTS knowledge_note_fts");

        const resetResult = sqliteClient
            .query(
                `UPDATE knowledge_engine
                 SET reindex_status = 'failed',
                     reindex_error = 'Interrupted by server restart',
                     updated_at = ?
                 WHERE reindex_status = 'running'`,
            )
            .run(nowUnix);
        resetReindexCount = resetResult.changes;
    });

    runStartup();
    return { backfilledNoteCount, resetReindexCount };
}
