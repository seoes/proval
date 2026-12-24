import { describe, expect, it } from "bun:test";
import type { ApprovalRequest } from "../review/approval.js";
import { requestPullRequestApprovalTool } from "./request-pull-request-approval.js";

describe("requestPullRequestApprovalTool", () => {
    it("records an approval request without calling a provider", async () => {
        const state: { value: ApprovalRequest | null } = { value: null };
        const tool = requestPullRequestApprovalTool(state);
        expect(tool.name).toBe("request_pull_request_approval");
        expect(tool.description).toContain("does not approve");

        expect(await tool.execute({ isRequested: true, reason: "No blocking findings" })).toEqual({ ok: true });
        expect(state.value).toEqual({ isRequested: true, reason: "No blocking findings" });

        expect(await tool.execute({ isRequested: false, reason: "Unresolved prior finding p-1" })).toEqual({
            ok: true,
        });
        expect(state.value).toEqual({ isRequested: false, reason: "Unresolved prior finding p-1" });
    });

    it("rejects a blank reason and keeps the previous result", async () => {
        const state: { value: ApprovalRequest | null } = { value: null };
        const tool = requestPullRequestApprovalTool(state);
        await expect(tool.execute({ isRequested: true, reason: "   \n " })).rejects.toThrow();
        expect(state.value).toBeNull();
    });
});
