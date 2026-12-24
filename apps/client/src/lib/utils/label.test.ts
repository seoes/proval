import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ActivityResponse, PrReviewOnPush } from "@proval/types";
import { approvalNotice, approvalStatusBadge } from "./label.js";

const noticeText =
    "Pull requests are not approved automatically after fixes. Set Auto Review to Every push to change this";

describe("approvalNotice", () => {
    const reviewOnPushList: PrReviewOnPush[] = ["off", "on_first_push", "on_every_push"];

    for (const isApprovalEnabled of [false, true]) {
        for (const reviewOnPush of reviewOnPushList) {
            test(`enabled=${isApprovalEnabled}, onPush=${reviewOnPush}`, () => {
                const expected = isApprovalEnabled && reviewOnPush !== "on_every_push" ? noticeText : null;
                assert.equal(approvalNotice(isApprovalEnabled, reviewOnPush), expected);
            });
        }
    }
});

describe("approvalStatusBadge", () => {
    type ApprovalActivity = Pick<ActivityResponse, "status" | "approvalStatus">;

    const cases: { name: string; activity: ApprovalActivity; expected: ReturnType<typeof approvalStatusBadge> }[] = [
        {
            name: "completed and approved",
            activity: { status: "completed", approvalStatus: "approved" },
            expected: { variant: "success", label: "Approved" },
        },
        {
            name: "completed and held",
            activity: { status: "completed", approvalStatus: "held" },
            expected: { variant: "warning", label: "Approval held" },
        },
        {
            name: "completed with null approval",
            activity: { status: "completed", approvalStatus: null },
            expected: null,
        },
        {
            name: "queued with approved",
            activity: { status: "queued", approvalStatus: "approved" },
            expected: null,
        },
        {
            name: "started with approved",
            activity: { status: "started", approvalStatus: "approved" },
            expected: null,
        },
        {
            name: "failed with approved",
            activity: { status: "failed", approvalStatus: "approved" },
            expected: { variant: "success", label: "Approved" },
        },
        {
            name: "canceled with approved",
            activity: { status: "canceled", approvalStatus: "approved" },
            expected: { variant: "success", label: "Approved" },
        },
    ];

    for (const { name, activity, expected } of cases) {
        test(name, () => {
            assert.deepEqual(approvalStatusBadge(activity), expected);
        });
    }
});
