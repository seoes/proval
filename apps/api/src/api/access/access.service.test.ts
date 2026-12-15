import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import type { AccessUpdateInput } from "@proval/types";

if (process.env.PROVAL_ACCESS_SERVICE_TEST_CHILD !== "1") {
    it("passes access service tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_ACCESS_SERVICE_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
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
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 31).toString("base64");

    const { default: db, migrate, gitProviderAccessTable, modelProviderTable } = await import("@proval/db");
    const { encrypt } = await import("../../util/encrypt.js");
    const { GitLabAccessService } = await import("./access.service.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../packages/db/src/migration") });

    const accessService = new GitLabAccessService();

    const baseAutoCreateInput: AccessUpdateInput = {
        name: "GitLab",
        baseUrl: "https://gitlab.example",
        autoCreateEnabled: true,
        defaultWebhookSecret: "secret-value",
        defaultModelProviderId: 1,
        defaultModelName: "test-model",
        defaultLanguage: "English",
        defaultPrEnabled: true,
        defaultPrMinAccessLevel: 0,
        defaultPrInlineReview: true,
        defaultPrReviewOnPush: "on_every_push",
        defaultPrReviewOnTrigger: true,
        defaultAutoRetry: false,
        defaultMaxRetries: 1,
        defaultPrReviewOnClose: "continue",
        defaultPrIgnoreDraft: true,
        defaultPrReplyEnabled: true,
        defaultPrMentionOnly: false,
        defaultIssueEnabled: true,
        defaultIssueMinAccessLevel: 0,
        defaultIssueCommentOnOpenEnabled: true,
        defaultIssueLabelOnOpenEnabled: true,
        defaultIssueReplyEnabled: true,
        defaultIssueMentionOnly: false,
    };

    beforeEach(async () => {
        db.$client.exec("DELETE FROM git_provider_access; DELETE FROM model_provider;");
        await db.insert(modelProviderTable).values({
            id: 1,
            provider: "openai",
            label: "Test",
            baseUrl: "https://model.example",
            apiKey: encrypt("key"),
        });
        await db.insert(gitProviderAccessTable).values({
            id: 1,
            provider: "gitlab",
            name: "GitLab",
            baseUrl: "https://gitlab.example",
            accessToken: encrypt("access-token"),
        });
    });

    afterAll(() => {
        db.$client.close();
    });

    describe("GitLabAccessService defaultPrReviewOnReviewer", () => {
        it("resets defaultPrReviewOnReviewer to false without violating NOT NULL when disabling autoCreateEnabled", async () => {
            await accessService.updateById(1, {
                ...baseAutoCreateInput,
                defaultPrReviewOnReviewer: true,
            });

            const disabled = await accessService.updateById(1, {
                name: "GitLab",
                baseUrl: "https://gitlab.example",
                autoCreateEnabled: false,
            });

            expect(disabled.autoCreateEnabled).toBe(false);
            expect(disabled.defaultPrReviewOnReviewer).toBe(false);
            const raw = await accessService.findByIdRaw(1);
            expect(raw.defaultPrReviewOnReviewer).toBe(false);
        });

        it("persists defaultPrReviewOnReviewer true when enabling autoCreateEnabled", async () => {
            const updated = await accessService.updateById(1, {
                ...baseAutoCreateInput,
                defaultPrReviewOnReviewer: true,
            });

            expect(updated.autoCreateEnabled).toBe(true);
            expect(updated.defaultPrReviewOnReviewer).toBe(true);
            const raw = await accessService.findByIdRaw(1);
            expect(raw.defaultPrReviewOnReviewer).toBe(true);
        });

        it("treats existing connection with defaultPrReviewOnReviewer false as having complete auto create config", async () => {
            await accessService.updateById(1, baseAutoCreateInput);

            const raw = await accessService.findByIdRaw(1);
            expect(raw.defaultPrReviewOnReviewer).toBe(false);
            expect(accessService.hasAutoCreateDefaultConfig(raw)).toBe(true);
        });

        it("rejects non boolean defaultPrReviewOnReviewer", async () => {
            await expect(
                accessService.updateById(1, {
                    ...baseAutoCreateInput,
                    defaultPrReviewOnReviewer: "yes" as unknown as boolean,
                }),
            ).rejects.toThrow("A boolean is required for defaultPrReviewOnReviewer");
        });
    });
}
