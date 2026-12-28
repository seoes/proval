import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { resolve } from "node:path";

if (process.env.PROVAL_REPO_BULK_TEST_CHILD !== "1") {
    it("passes repository bulk update tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_REPO_BULK_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
            stdout: "pipe",
            stderr: "pipe",
        });
        if (result.exitCode !== 0) {
            throw new Error(result.stdout.toString() + result.stderr.toString());
        }
        expect(result.exitCode).toBe(0);
    }, 30000);
} else {
    process.env.DB_FILE_NAME = ":memory:";
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 17).toString("base64");

    const {
        default: db,
        migrate,
        knowledgeSourceTable,
        modelProviderTable,
        repositoryKnowledgeSourceTable,
        repositoryTable,
    } = await import("@proval/db");
    const { encrypt } = await import("../../util/encrypt.js");
    const { RepositoryService } = await import("./repository.service.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../packages/db/src/migration") });
    const service = new RepositoryService();

    beforeEach(async () => {
        db.$client.exec(
            "DELETE FROM repository_knowledge_source; DELETE FROM repository; DELETE FROM knowledge_source; DELETE FROM model_provider;",
        );
        await db.insert(modelProviderTable).values([
            { id: 1, provider: "openai", label: "P1", baseUrl: "http://localhost:1/v1", apiKey: encrypt("k1") },
            { id: 2, provider: "openai", label: "P2", baseUrl: "http://localhost:2/v1", apiKey: encrypt("k2") },
        ]);
        await db.insert(knowledgeSourceTable).values([
            { id: 1, name: "Services", sourceType: "local_directory", localPath: "/tmp/a" },
            { id: 2, name: "Wiki", sourceType: "local_directory", localPath: "/tmp/b" },
        ]);
        await db.insert(repositoryTable).values([
            {
                id: 1,
                path: "org/one",
                description: "First",
                provider: "forgejo",
                language: "English",
                userPrompt: "Old prompt 1",
                modelProviderId: 1,
                modelName: "model-a",
                prInlineReview: true,
                webhookSecret: encrypt("secret-1"),
            },
            {
                id: 2,
                path: "org/two",
                description: "Second",
                provider: "github",
                language: "Spanish",
                userPrompt: "Old prompt 2",
                modelProviderId: 1,
                modelName: "model-b",
                prInlineReview: false,
            },
        ]);
    });

    afterAll(() => {
        db.$client.close();
    });

    describe("RepositoryService.bulkUpdate", () => {
        it("updates only selected repositories and fields while preserving untouched values", async () => {
            const result = await service.bulkUpdate({
                repositoryIdList: [1],
                patch: {
                    language: "",
                    userPrompt: null,
                    modelProviderId: 2,
                    modelName: "model-new",
                    prReviewOnReviewer: true,
                },
            });
            expect(result).toEqual({ updatedCount: 1 });

            const repo1 = await service.findById(1);
            expect(repo1.language).toBe("");
            expect(repo1.userPrompt).toBeNull();
            expect(repo1.modelProviderId).toBe(2);
            expect(repo1.modelName).toBe("model-new");
            expect(repo1.description).toBe("First");
            expect(repo1.prInlineReview).toBe(true);
            expect(repo1.prReviewOnReviewer).toBe(true);

            const repo2 = await service.findById(2);
            expect(repo2.language).toBe("Spanish");
            expect(repo2.userPrompt).toBe("Old prompt 2");
            expect(repo2.modelProviderId).toBe(1);
        });

        it("replaces linked knowledge sources and keeps github prReviewOnReviewer null", async () => {
            await service.bulkUpdate({
                repositoryIdList: [1, 2],
                patch: {
                    prReviewOnReviewer: true,
                    knowledgeSelectionMode: "selected",
                    knowledgeSourceIdList: [2],
                },
            });

            const repo1 = await service.findById(1);
            const repo2 = await service.findById(2);
            expect(repo1.prReviewOnReviewer).toBe(true);
            expect(repo2.prReviewOnReviewer).toBeNull();
            expect(repo1.knowledgeSourceIdList).toEqual([2]);
            expect(repo2.knowledgeSourceIdList).toEqual([2]);
        });

        it("rejects empty repository list or empty patch", async () => {
            await expect(service.bulkUpdate({ repositoryIdList: [], patch: { language: "" } })).rejects.toThrow(
                "Select at least one repository",
            );
            await expect(service.bulkUpdate({ repositoryIdList: [1], patch: {} })).rejects.toThrow(
                "Select at least one setting to update",
            );
        });
    });
}
