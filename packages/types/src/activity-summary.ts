import type { ActivityResponse } from "./activity-log.js";

export type DashboardRange = "24h" | "7d" | "30d" | "mtd" | "year";

export type ActivityStats = {
    totalActivity: number;
    errors: number;
    prReviews: number;
    prReplies: number;
    issueReplies: number;
};

export type TokenSeriesPoint = {
    bucketStart: string;
    tokens: number;
    inputToken: number;
    outputToken: number;
    cachedInputToken: number;
    byModel: Record<string, number>;
    byRepository: Record<string, number>;
};

export type TokenBreakdownItem = {
    label: string;
    tokens: number;
};

export type ActivitySummaryResponse = {
    range: DashboardRange;
    stats: ActivityStats;
    recent: ActivityResponse[];
    tokenSeries: TokenSeriesPoint[];
    tokensByModel: TokenBreakdownItem[];
    tokensByRepository: TokenBreakdownItem[];
    inProgress: ActivityResponse[];
};
