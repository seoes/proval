import db, { activityTable, commentTable, and, eq } from "@proval/db";

export type CommentType = (typeof commentTable.$inferSelect)["type"];

export class CommentService {
    public async create(activityId: number, type: CommentType, commentId: number, body: string) {
        if (commentId < 1) return;
        await db
            .insert(commentTable)
            .values({
                activityId,
                type,
                commentId,
                body,
            })
            .onConflictDoNothing();
    }

    public async find(repositoryId: number, type: CommentType, commentId: number) {
        const [comment] = await db
            .select()
            .from(commentTable)
            .innerJoin(activityTable, eq(commentTable.activityId, activityTable.id))
            .where(
                and(
                    eq(activityTable.repositoryId, repositoryId),
                    eq(commentTable.type, type),
                    eq(commentTable.commentId, commentId),
                ),
            );
        return comment ?? null;
    }

    /** Comments recorded as replies to bots on the same repository and PR as the given activity. */
    public async findReplyCommentList(activityId: number): Promise<Array<{ type: CommentType; commentId: number }>> {
        if (activityId <= 0) return [];
        const [activity] = await db
            .select({ repositoryId: activityTable.repositoryId, targetIid: activityTable.targetIid })
            .from(activityTable)
            .where(eq(activityTable.id, activityId));
        if (activity?.repositoryId == null) return [];
        return db
            .select({ type: commentTable.type, commentId: commentTable.commentId })
            .from(commentTable)
            .innerJoin(activityTable, eq(commentTable.activityId, activityTable.id))
            .where(
                and(
                    eq(activityTable.type, "pr_reply"),
                    eq(activityTable.repositoryId, activity.repositoryId),
                    eq(activityTable.targetIid, activity.targetIid),
                ),
            );
    }
}
