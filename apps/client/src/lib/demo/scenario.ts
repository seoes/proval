// Fictional content only. Never paste logs, code or names from a real instance.

import {
    expenseBudgetAlertArtifact,
    expenseCsvImportArtifact,
    webAppInvoiceExportArtifact,
    webAppNotificationArtifact,
    webAuthPasswordResetArtifact,
    webAuthRefreshRotationArtifact,
} from "./scenario-artifact.js";

export type ScenarioFile = {
    path: string;
    /** null means an unchanged context file */
    status: "added" | "modified" | null;
    /** Whole file. Every line starts with " ", "+" or "-" */
    body: string;
};

export type ScenarioFinding = {
    path: string;
    /** Text found on exactly one head line. The line number is computed from it */
    anchor: string;
    severity: "problem" | "suggestion";
    title: string;
    verification: string;
    problem: string;
    impact: string;
    fix: string;
    suggestedCode?: string;
};

export type ScenarioReviewUnit = {
    name: string;
    description: string;
    files: string[];
    related: { path: string; reason: string }[];
    summary: string;
    findingList: ScenarioFinding[];
    ruledOut: string;
};

export type Scenario = {
    repositoryPath: string;
    title: string;
    description: string;
    author: string;
    sourceBranch: string;
    fileList: ScenarioFile[];
    grepList: { pattern: string; path?: string }[];
    unitList: ScenarioReviewUnit[];
    planSummary: string;
    reviewComment: string;
    /** pr_reply. The anchor is used by an inline review thread */
    thread: { path: string; anchor: string; author: string; question: string; reply: string };
    issue: {
        title: string;
        description: string;
        author: string;
        label: string;
        openComment: string;
        question: string;
        reply: string;
        relatedList: { number: number; title: string; state: "opened" | "closed" | "merged" }[];
    };
    artifact: Record<"product" | "code" | "change", string>;
};

function addedBody(text: string): string {
    return text
        .split("\n")
        .map((line) => `+${line}`)
        .join("\n");
}

function contextBody(text: string): string {
    return text
        .split("\n")
        .map((line) => ` ${line}`)
        .join("\n");
}

export const webAppInvoiceExportScenario: Scenario = {
    repositoryPath: "dowonseo/web-app",
    title: "Add CSV export to the invoice history page",
    description:
        "Adds an invoice CSV export path for workspace members. The server route filters by invoice status and date, records an audit event, and returns a downloadable file. The client helper builds a dated file name and triggers the browser download.",
    artifact: webAppInvoiceExportArtifact,
    author: "Mina Park",
    sourceBranch: "feature/invoice-csv-export",
    fileList: [
        {
            path: "src/billing/export/invoice-csv.ts",
            status: "modified",
            body: String.raw` import type { Invoice } from "../invoice/invoice.types.js";
+
+export const CSV_HEADER_LIST = [
+    "Invoice number",
+    "Customer",
+    "Issued on",
+    "Due on",
+    "Status",
+    "Subtotal",
+    "Tax",
+    "Total",
+];
+
+function escapeCsvField(value: string): string {
+    if (!/[",\n\r]/.test(value)) {
+        return value;
+    }
+    return '"' + value.replaceAll('"', '""') + '"';
+}
+
 export function formatInvoiceDate(date: Date): string {
     return date.toISOString().slice(0, 10);
 }
+
 function formatAmount(amountCents: number): string {
     return (amountCents / 100).toFixed(2);
 }
+
 export function buildInvoiceCsvRow(invoice: Invoice): string[] {
     return [
         invoice.number,
         invoice.customerName,
         formatInvoiceDate(invoice.issuedAt),
         formatInvoiceDate(invoice.dueAt),
         invoice.status,
         formatAmount(invoice.subtotalCents),
         formatAmount(invoice.taxCents),
         formatAmount(invoice.totalCents),
     ];
 }
+
+export function buildInvoiceCsv(invoiceList: Invoice[]): string {
+    const lineList = [CSV_HEADER_LIST, ...invoiceList.map(buildInvoiceCsvRow)];
+    return lineList
+        .map((fieldList) => fieldList.map((field) => escapeCsvField(field)).join(","))
+        .join("\n");
+}`,
        },
        {
            path: "src/billing/export/export-invoice.route.ts",
            status: "added",
            body: addedBody(String.raw`import { recordAuditEvent } from "../audit/audit-log.js";
import { requireSession } from "../auth/require-session.js";
import { InvoiceService } from "../invoice/invoice.service.js";
import type { InvoiceFilter, InvoiceStatus } from "../invoice/invoice.types.js";
import { buildInvoiceCsv } from "./invoice-csv.js";

const INVOICE_STATUS_LIST: InvoiceStatus[] = ["draft", "open", "paid", "void"];

function parseStatus(value: string | null): InvoiceStatus | undefined {
    if (value && INVOICE_STATUS_LIST.includes(value as InvoiceStatus)) {
        return value as InvoiceStatus;
    }
    return undefined;
}

function buildFilter(url: URL): InvoiceFilter {
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const fromDate = from ? new Date(from + "T00:00:00.000Z") : undefined;
    const toDate = to ? new Date(to + "T00:00:00.000Z") : undefined;
    return {
        fromDate,
        toDate,
        status: parseStatus(url.searchParams.get("status")),
    };
}

export async function handleInvoiceExport(request: Request): Promise<Response> {
    const session = await requireSession(request);
    if (!session.workspaceId) {
        return new Response("Workspace not selected", { status: 403 });
    }
    const filter = buildFilter(new URL(request.url));
    const invoiceService = new InvoiceService();
    const invoiceList = await invoiceService.listForExport(session.workspaceId, filter);
    const csv = buildInvoiceCsv(invoiceList);
    await recordAuditEvent({
        workspaceId: session.workspaceId,
        userId: session.userId,
        action: "invoice.export",
        metadata: {
            rowCount: invoiceList.length,
            status: filter.status ?? "all",
        },
    });
    return new Response(csv, {
        status: 200,
        headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="invoices.csv"',
            "Cache-Control": "no-store",
        },
    });
}`),
        },
        {
            path: "src/billing/export/download.ts",
            status: "added",
            body: addedBody(String.raw`const CSV_MIME_TYPE = "text/csv;charset=utf-8";

function padTwo(value: number): string {
    return String(value).padStart(2, "0");
}

export function buildInvoiceExportFileName(exportedAt: Date): string {
    const year = exportedAt.getFullYear();
    const month = padTwo(exportedAt.getMonth() + 1);
    const day = padTwo(exportedAt.getDate());
    return "invoices-" + year + "-" + month + "-" + day + ".csv";
}

export function createInvoiceCsvBlob(csv: string): Blob {
    return new Blob([csv], { type: CSV_MIME_TYPE });
}

export function downloadInvoiceCsv(csv: string, fileName: string): void {
    const blob = createInvoiceCsvBlob(csv);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

export function isInvoiceCsvExportSupported(): boolean {
    return typeof URL !== "undefined" && typeof URL.createObjectURL === "function";
}`),
        },
        {
            path: "src/billing/export/invoice-csv.test.ts",
            status: "added",
            body: addedBody(String.raw`import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Invoice } from "../invoice/invoice.types.js";
import { CSV_HEADER_LIST, buildInvoiceCsv, buildInvoiceCsvRow, formatInvoiceDate } from "./invoice-csv.js";

function createInvoice(overrides: Partial<Invoice> = {}): Invoice {
    return {
        id: "inv-1001",
        workspaceId: "ws-demo",
        number: "INV-1001",
        customerName: "Acme Studio",
        issuedAt: new Date("2026-03-01T09:00:00.000Z"),
        dueAt: new Date("2026-03-31T09:00:00.000Z"),
        status: "open",
        subtotalCents: 120000,
        taxCents: 12000,
        totalCents: 132000,
        ...overrides,
    };
}

describe("invoice CSV export", () => {
    test("formats the header columns", () => {
        assert.deepEqual(CSV_HEADER_LIST, [
            "Invoice number",
            "Customer",
            "Issued on",
            "Due on",
            "Status",
            "Subtotal",
            "Tax",
            "Total",
        ]);
    });

    test("formats a single invoice row", () => {
        const row = buildInvoiceCsvRow(createInvoice());
        assert.deepEqual(row, [
            "INV-1001",
            "Acme Studio",
            "2026-03-01",
            "2026-03-31",
            "open",
            "1200.00",
            "120.00",
            "1320.00",
        ]);
    });

    test("quotes fields with commas and quotes", () => {
        const csv = buildInvoiceCsv([createInvoice({ customerName: 'Acme, "North" Studio' })]);
        assert.match(csv, /"Acme, ""North"" Studio"/);
    });

    test("formats dates as calendar days", () => {
        assert.equal(formatInvoiceDate(new Date("2026-03-09T23:45:00.000Z")), "2026-03-09");
    });
});`),
        },
        {
            path: "src/billing/invoice/invoice.repository.ts",
            status: "modified",
            body: String.raw` import type { InvoiceDatabase, InvoiceRow } from "./invoice.database.js";
 import { openInvoiceDatabase } from "./invoice.database.js";
 import type { Invoice, InvoiceFilter } from "./invoice.types.js";
+
+const EXPORT_BATCH_SIZE = 200;
+
 function toInvoice(row: InvoiceRow): Invoice {
     return {
         id: row.id,
         workspaceId: row.workspaceId,
         number: row.number,
         customerName: row.customerName,
         issuedAt: row.issuedAt,
         dueAt: row.dueAt,
         status: row.status,
         subtotalCents: row.subtotalCents,
         taxCents: row.taxCents,
         totalCents: row.totalCents,
     };
 }
+
+function matchesFilter(row: InvoiceRow, filter: InvoiceFilter): boolean {
+    if (filter.fromDate && row.issuedAt.getTime() < filter.fromDate.getTime()) {
+        return false;
+    }
+    if (filter.toDate && row.issuedAt.getTime() > filter.toDate.getTime()) {
+        return false;
+    }
+    if (filter.status && row.status !== filter.status) {
+        return false;
+    }
+    return true;
+}
+
 export class InvoiceRepository {
     constructor(private readonly database: InvoiceDatabase) {}
+
     async findById(workspaceId: string, invoiceId: string): Promise<Invoice | undefined> {
         const row = await this.database.selectInvoiceById(workspaceId, invoiceId);
         return row ? toInvoice(row) : undefined;
     }
+
+    async listForExport(workspaceId: string, filter: InvoiceFilter): Promise<Invoice[]> {
+        const invoiceList: Invoice[] = [];
+        let offset = 0;
+        while (true) {
+            const rowList = await this.database.selectInvoiceList({
+                workspaceId,
+                limit: EXPORT_BATCH_SIZE,
+                offset,
+            });
+            for (const row of rowList) {
+                if (matchesFilter(row, filter)) {
+                    invoiceList.push(toInvoice(row));
+                }
+            }
+            if (rowList.length < EXPORT_BATCH_SIZE) {
+                break;
+            }
+            offset += rowList.length;
+        }
+        return invoiceList;
+    }
+}
+
+export function openInvoiceRepository(): InvoiceRepository {
+    return new InvoiceRepository(openInvoiceDatabase());
+}`,
        },
        {
            path: "src/billing/invoice/invoice.types.ts",
            status: null,
            body: contextBody(String.raw`export type InvoiceStatus = "draft" | "open" | "paid" | "void";

export interface Invoice {
    id: string;
    workspaceId: string;
    number: string;
    customerName: string;
    issuedAt: Date;
    dueAt: Date;
    status: InvoiceStatus;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
}

export interface InvoiceFilter {
    fromDate?: Date;
    toDate?: Date;
    status?: InvoiceStatus;
}

export interface InvoiceSummary {
    totalCount: number;
    openCount: number;
    overdueCount: number;
    totalCents: number;
}

export function isInvoiceOverdue(invoice: Invoice, now: Date): boolean {
    if (invoice.status === "paid" || invoice.status === "void") {
        return false;
    }
    return invoice.dueAt.getTime() < now.getTime();
}

export function summarizeInvoiceList(invoiceList: Invoice[], now: Date): InvoiceSummary {
    const summary: InvoiceSummary = {
        totalCount: invoiceList.length,
        openCount: 0,
        overdueCount: 0,
        totalCents: 0,
    };
    for (const invoice of invoiceList) {
        if (invoice.status === "open") {
            summary.openCount += 1;
        }
        if (isInvoiceOverdue(invoice, now)) {
            summary.overdueCount += 1;
        }
        summary.totalCents += invoice.totalCents;
    }
    return summary;
}`),
        },
        {
            path: "src/billing/invoice/invoice.database.ts",
            status: null,
            body: contextBody(String.raw`import type { InvoiceStatus } from "./invoice.types.js";

export interface InvoiceRow {
    id: string;
    workspaceId: string;
    number: string;
    customerName: string;
    issuedAt: Date;
    dueAt: Date;
    status: InvoiceStatus;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
}

export interface InvoiceQuery {
    workspaceId: string;
    limit: number;
    offset: number;
}

export interface InvoiceDatabase {
    selectInvoiceList(query: InvoiceQuery): Promise<InvoiceRow[]>;
    selectInvoiceById(workspaceId: string, invoiceId: string): Promise<InvoiceRow | undefined>;
}

export class MemoryInvoiceDatabase implements InvoiceDatabase {
    private rowList: InvoiceRow[] = [];

    async selectInvoiceList(query: InvoiceQuery): Promise<InvoiceRow[]> {
        return this.rowList
            .filter((row) => row.workspaceId === query.workspaceId)
            .slice(query.offset, query.offset + query.limit);
    }

    async selectInvoiceById(workspaceId: string, invoiceId: string): Promise<InvoiceRow | undefined> {
        return this.rowList.find((row) => row.workspaceId === workspaceId && row.id === invoiceId);
    }

    replaceRowList(rowList: InvoiceRow[]): void {
        this.rowList = [...rowList];
    }
}

let sharedDatabase: InvoiceDatabase | null = null;

export function openInvoiceDatabase(): InvoiceDatabase {
    if (!sharedDatabase) {
        sharedDatabase = new MemoryInvoiceDatabase();
    }
    return sharedDatabase;
}`),
        },
        {
            path: "src/billing/invoice/invoice.service.ts",
            status: null,
            body: contextBody(String.raw`import { InvoiceRepository, openInvoiceRepository } from "./invoice.repository.js";
import type { Invoice, InvoiceFilter } from "./invoice.types.js";

export class InvoiceService {
    constructor(private readonly repository: InvoiceRepository = openInvoiceRepository()) {}

    async findById(workspaceId: string, invoiceId: string): Promise<Invoice | undefined> {
        return this.repository.findById(workspaceId, invoiceId);
    }

    async listForExport(workspaceId: string, filter: InvoiceFilter): Promise<Invoice[]> {
        if (!workspaceId) {
            throw new Error("Workspace ID is required");
        }
        return this.repository.listForExport(workspaceId, filter);
    }

    async countOpenInvoice(workspaceId: string, now: Date): Promise<number> {
        const filter: InvoiceFilter = {
            status: "open",
            toDate: now,
        };
        const invoiceList = await this.repository.listForExport(workspaceId, filter);
        return invoiceList.length;
    }

    async hasOverdueInvoice(workspaceId: string, now: Date): Promise<boolean> {
        const filter: InvoiceFilter = {
            status: "open",
            toDate: now,
        };
        const invoiceList = await this.repository.listForExport(workspaceId, filter);
        return invoiceList.some((invoice) => invoice.dueAt.getTime() < now.getTime());
    }
}`),
        },
        {
            path: "src/billing/invoice/invoice-query.ts",
            status: null,
            body: contextBody(String.raw`import type { InvoiceFilter, InvoiceStatus } from "./invoice.types.js";

const STATUS_LIST: InvoiceStatus[] = ["draft", "open", "paid", "void"];
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseStartOfDay(value: string | null): Date | undefined {
    if (!value || !DATE_ONLY_PATTERN.test(value)) {
        return undefined;
    }
    const date = new Date(value + "T00:00:00.000Z");
    return Number.isNaN(date.getTime()) ? undefined : date;
}

function parseEndOfDay(value: string | null): Date | undefined {
    if (!value || !DATE_ONLY_PATTERN.test(value)) {
        return undefined;
    }
    const date = new Date(value + "T23:59:59.999Z");
    return Number.isNaN(date.getTime()) ? undefined : date;
}

function parseStatus(value: string | null): InvoiceStatus | undefined {
    if (value && STATUS_LIST.includes(value as InvoiceStatus)) {
        return value as InvoiceStatus;
    }
    return undefined;
}

export function parseInvoiceFilter(searchParams: URLSearchParams): InvoiceFilter {
    return {
        fromDate: parseStartOfDay(searchParams.get("from")),
        toDate: parseEndOfDay(searchParams.get("to")),
        status: parseStatus(searchParams.get("status")),
    };
}

export function hasActiveInvoiceFilter(filter: InvoiceFilter): boolean {
    return Boolean(filter.fromDate || filter.toDate || filter.status);
}`),
        },
        {
            path: "src/billing/auth/require-session.ts",
            status: null,
            body: contextBody(String.raw`export interface Session {
    userId: string;
    workspaceId: string | null;
    role: "owner" | "admin" | "member" | "viewer";
}

export class SessionError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
        this.name = "SessionError";
    }
}

const SESSION_COOKIE_NAME = "session";

function readCookie(request: Request, name: string): string | null {
    const cookieHeader = request.headers.get("cookie");
    if (!cookieHeader) {
        return null;
    }
    for (const part of cookieHeader.split(";")) {
        const [key, ...rest] = part.trim().split("=");
        if (key === name) {
            return rest.join("=") || null;
        }
    }
    return null;
}

export async function requireSession(request: Request): Promise<Session> {
    const sessionToken = readCookie(request, SESSION_COOKIE_NAME);
    if (!sessionToken) {
        throw new SessionError("Missing session", 401);
    }
    const session = await resolveSessionToken(sessionToken);
    if (!session) {
        throw new SessionError("Invalid session", 401);
    }
    return session;
}

async function resolveSessionToken(token: string): Promise<Session | null> {
    if (token.length < 16) {
        return null;
    }
    return {
        userId: "user-" + token.slice(0, 8),
        workspaceId: "ws-demo",
        role: "member",
    };
}`),
        },
        {
            path: "src/billing/audit/audit-log.ts",
            status: null,
            body: contextBody(String.raw`export type AuditAction = "invoice.export" | "invoice.download" | "invoice.delete";

export interface AuditEventInput {
    workspaceId: string;
    userId: string;
    action: AuditAction;
    metadata: Record<string, string | number | boolean>;
}

export interface AuditEvent extends AuditEventInput {
    id: string;
    createdAt: Date;
}

const auditEventList: AuditEvent[] = [];
let nextAuditId = 1;

export async function recordAuditEvent(input: AuditEventInput): Promise<AuditEvent> {
    const event: AuditEvent = {
        ...input,
        id: "audit-" + nextAuditId,
        createdAt: new Date(),
    };
    nextAuditId += 1;
    auditEventList.push(event);
    return event;
}

export function listAuditEvent(workspaceId: string): AuditEvent[] {
    return auditEventList.filter((event) => event.workspaceId === workspaceId);
}

export function clearAuditEvent(): void {
    auditEventList.length = 0;
    nextAuditId = 1;
}`),
        },
    ],
    grepList: [
        { pattern: "buildInvoiceCsv" },
        { pattern: "escapeCsvField", path: "src/billing/export/invoice-csv.ts" },
        { pattern: "invoices", path: "src/billing/export/export-invoice.route.ts" },
        { pattern: "listForExport" },
        { pattern: "recordAuditEvent", path: "src/billing/audit/audit-log.ts" },
        { pattern: "requireSession", path: "src/billing/auth/require-session.ts" },
        { pattern: "parseInvoiceFilter" },
        { pattern: "EXPORT_BATCH_SIZE", path: "src/billing/invoice/invoice.repository.ts" },
        { pattern: "buildInvoiceExportFileName", path: "src/billing/export/download.ts" },
        { pattern: "InvoiceFilter", path: "src/billing/invoice/invoice.types.ts" },
        { pattern: "workspaceId", path: "src/billing/export" },
        { pattern: "formatAmount", path: "src/billing/export/invoice-csv.ts" },
        { pattern: "createObjectURL", path: "src/billing/export/download.ts" },
        { pattern: "selectInvoiceList", path: "src/billing/invoice/invoice.database.ts" },
        { pattern: "toDate", path: "src/billing/export/export-invoice.route.ts" },
    ],
    unitList: [
        {
            name: "Invoice CSV serialization",
            description:
                "Groups the CSV writer and its regression tests because both define the exported column order and field escaping contract.",
            files: ["src/billing/export/invoice-csv.ts", "src/billing/export/invoice-csv.test.ts"],
            related: [
                {
                    path: "src/billing/invoice/invoice.types.ts",
                    reason: "Invoice fields and status values are listed in each CSV row.",
                },
            ],
            summary:
                "The CSV writer builds a header row and maps each invoice into ordered fields for number, customer, dates, status, and amounts. It quotes cells that contain commas, quotes, or line breaks and formats dates as calendar days. The new tests cover the header, a full row, quoting, and date formatting.",
            findingList: [
                {
                    path: "src/billing/export/invoice-csv.ts",
                    anchor: 'if (!/[",\\n\\r]/.test(value)) {',
                    severity: "problem",
                    title: "Neutralize spreadsheet formula prefixes in exported fields",
                    verification:
                        "Checked every cell path in buildInvoiceCsv and buildInvoiceCsvRow. Customer names and invoice numbers are user supplied values that reach escapeCsvField unchanged. The only sanitization is the comma, quote, and line break check, so a value that begins with an equals sign passes through untouched.",
                    problem:
                        "escapeCsvField only quotes values that contain a comma, quote, or line break. It does not guard values that begin with a spreadsheet formula character, so a customer name that starts with an equals sign is written as a live formula.",
                    impact: "Opening the export in a spreadsheet application can evaluate formulas from untrusted customer data and make the file unsafe for finance teams.",
                    fix: "Prefix values that begin with an equals sign, plus sign, minus sign, or at sign with a single quote before applying CSV quoting. Add a test for a formula shaped customer name.",
                    suggestedCode: [
                        "const FORMULA_PREFIX_PATTERN = /^[=+@]|^-/;",
                        "",
                        "function escapeCsvField(value: string): string {",
                        '    const safeValue = FORMULA_PREFIX_PATTERN.test(value) ? "\'" + value : value;',
                        '    if (!/[",\\n\\r]/.test(safeValue)) {',
                        "        return safeValue;",
                        "    }",
                        "    return '\"' + safeValue.replaceAll('\"', '\"\"') + '\"';",
                        "}",
                    ].join("\n"),
                },
            ],
            ruledOut:
                "Checked whether the row builder can emit a decimal comma because of locale formatting. It uses toFixed on integer cents, so the decimal point stays stable.",
        },
        {
            name: "Invoice export route",
            description:
                "Groups the server export route and the repository query it calls because the route delegates invoice loading and date filtering to the repository.",
            files: ["src/billing/export/export-invoice.route.ts", "src/billing/invoice/invoice.repository.ts"],
            related: [
                {
                    path: "src/billing/invoice/invoice-query.ts",
                    reason: "Existing filter parser defines the date and status validation contract for invoice queries.",
                },
                {
                    path: "src/billing/auth/require-session.ts",
                    reason: "Route calls requireSession before loading workspace invoices.",
                },
                {
                    path: "src/billing/audit/audit-log.ts",
                    reason: "Route records an audit event after a successful export.",
                },
                {
                    path: "src/billing/invoice/invoice.service.ts",
                    reason: "Service method forwards the workspace and filter to the repository.",
                },
                {
                    path: "src/billing/invoice/invoice.types.ts",
                    reason: "InvoiceFilter carries the date bounds that drive repository filtering.",
                },
            ],
            summary:
                "The new route authenticates the session, builds an invoice filter from query parameters, loads matching invoices through InvoiceService, and returns a CSV response with no store caching. It records an audit event with the row count and selected status. The repository adds a paged listForExport method that applies date and status filters to each row batch.",
            findingList: [
                {
                    path: "src/billing/export/export-invoice.route.ts",
                    anchor: 'const toDate = to ? new Date(to + "T00:00:00.000Z") : undefined;',
                    severity: "problem",
                    title: "Include invoices issued on the selected end date",
                    verification:
                        "Traced buildFilter through InvoiceService.listForExport into InvoiceRepository.matchesFilter. The repository rejects rows when issuedAt is greater than filter.toDate. The route builds toDate at midnight UTC, so every invoice issued later on the selected end date is dropped.",
                    problem:
                        "buildFilter creates toDate at midnight UTC for the selected end date. InvoiceRepository.matchesFilter keeps rows up to and including that timestamp, so invoices issued during the rest of that day are omitted.",
                    impact: "Finance users receive an export that silently misses the final day of the requested range, which makes reconciliation reports wrong.",
                    fix: "Set toDate to the last millisecond of the selected day, or make the repository upper bound exclusive and pass the start of the following day.",
                },
                {
                    path: "src/billing/export/export-invoice.route.ts",
                    anchor: 'const INVOICE_STATUS_LIST: InvoiceStatus[] = ["draft", "open", "paid", "void"];',
                    severity: "suggestion",
                    title: "Reuse parseInvoiceFilter for route query parsing",
                    verification:
                        "Reviewed invoice-query.ts and compared it with buildFilter in the new route. parseInvoiceFilter already validates status values and normalizes both date bounds. The route repeats the same list and date logic with different behavior.",
                    problem:
                        "The route introduces a second status list and date parser instead of using the existing parseInvoiceFilter helper. The two copies have already drifted on how the end date is handled.",
                    impact: "Filter rules can diverge between normal invoice queries and the CSV export, which makes date and status bugs harder to spot.",
                    fix: "Import parseInvoiceFilter from invoice-query.ts and pass the request search parameters directly.",
                },
            ],
            ruledOut:
                "Checked whether missing workspace selection bypasses authorization. requireSession returns a nullable workspace and the route rejects that case before any invoice read.",
        },
        {
            name: "Client download helper",
            description:
                "Groups the browser download helper because it owns file naming and blob creation for the exported CSV response.",
            files: ["src/billing/export/download.ts"],
            related: [
                {
                    path: "src/billing/export/export-invoice.route.ts",
                    reason: "Route response sets the CSV media type that the download helper mirrors in its blob.",
                },
            ],
            summary:
                "The download helper builds a dated invoice file name, creates a CSV blob, and triggers a temporary anchor click before revoking the object URL. It also exposes a feature check for browsers that support object URLs.",
            findingList: [
                {
                    path: "src/billing/export/download.ts",
                    anchor: 'const CSV_MIME_TYPE = "text/csv;charset=utf-8";',
                    severity: "suggestion",
                    title: "Share the CSV media type between server and client",
                    verification:
                        "Compared the Content-Type header in export-invoice.route.ts with the CSV_MIME_TYPE constant in download.ts. Both spell the media type separately and use different whitespace.",
                    problem:
                        "The CSV media type is written independently in the route response and in the browser download helper. Small formatting differences between the two strings can make future changes easy to miss.",
                    impact: "Keeping the media type in one module reduces the chance that one download path serves a different type from the server response.",
                    fix: "Export a shared invoice CSV media type constant from invoice-csv.ts and use it in both files.",
                },
            ],
            ruledOut:
                "Checked whether revoking the object URL immediately cancels the download. The click dispatches synchronously and browsers capture the blob before the revoke call runs in the tested path.",
        },
    ],
    planSummary:
        "The pull request adds a CSV export path for the billing invoice history. It introduces a CSV serializer with tests, a server route that reads filtered invoices and records an audit event, a repository query for export rows, and a browser download helper that names a dated file and triggers the save.",
    reviewComment: [
        "Hi Mina, thanks for adding the invoice CSV export and wiring the audit event into the route.",
        "",
        "## Overview",
        "",
        "This change adds a server route that exports filtered invoices as CSV and a client helper that downloads the file with a dated name. It reuses the invoice service and records an audit event for each export. Two fixes are needed before approval because the export can drop the final day of a range and the CSV writer does not neutralize formula prefixes.",
        "",
        "## Main Issues",
        "",
        "⚫️ [PROBLEM] Include invoices issued on the selected end date",
        "",
        "The route builds the end date at midnight UTC while `InvoiceRepository.matchesFilter` keeps rows up to and including that timestamp. Invoices issued later on the selected end date are missing from the file. Set the end date to the last millisecond of the day or make the upper bound exclusive.",
        "",
        "`src/billing/export/export-invoice.route.ts` line 20.",
        "",
        "⚫️ [PROBLEM] Neutralize spreadsheet formula prefixes in exported fields",
        "",
        "`escapeCsvField` quotes commas, quotes, and line breaks, but it returns values that start with a spreadsheet formula character unchanged. A customer name that starts with an equals sign is written as a live formula. Prefix those values with a single quote before CSV quoting and cover it with a test.",
        "",
        "`src/billing/export/invoice-csv.ts` line 15.",
        "",
        "## Additional Notes",
        "",
        "`src/billing/export/export-invoice.route.ts` line 7, the route keeps its own status list and date parsing instead of calling `parseInvoiceFilter` from `invoice-query.ts`.",
        "`src/billing/export/download.ts` line 1, the CSV media type is defined separately on the server and client. Consider a shared constant.",
        "",
        "This pull request should not be approved until the end date and CSV escaping issues are resolved.",
    ].join("\n"),
    thread: {
        path: "src/billing/export/invoice-csv.ts",
        anchor: "function escapeCsvField(value: string): string {",
        author: "Mina Park",
        question: "Should this helper also handle values that start with an equals sign?",
        reply: "Yes. `escapeCsvField` only quotes values with a comma, quote, or line break, so a customer name that starts with an equals sign is written as a live formula. Prefix values that start with `=`, `+`, `-`, or `@` with a single quote before the quoting step, and add a test for it.",
    },
    issue: {
        title: "Invoice export misses the final day of a filtered range",
        description:
            "When a date range is selected in the invoice history page, the downloaded CSV stops one day early. The report should include invoices issued on the selected end date.",
        author: "Riley Chen",
        label: "bug",
        openComment:
            "Thanks for the report. `buildFilter` in `src/billing/export/export-invoice.route.ts` sets the end date to midnight UTC, so invoices issued later that day are dropped. `parseInvoiceFilter` in `src/billing/invoice/invoice-query.ts` already uses the end of the day, so reusing it should fix the range.",
        question: "Can we add a regression test for an invoice issued late on the end date?",
        reply: "Yes. `src/billing/export/invoice-csv.test.ts` only covers formatting. Add a route test with an invoice issued at 18:00 UTC on the end date and check that its number appears in the CSV.",
        relatedList: [
            { number: 134, title: "Add status filter to the invoice history page", state: "merged" },
            { number: 136, title: "Record audit events for billing exports", state: "closed" },
            { number: 138, title: "Add dated file name to invoice downloads", state: "opened" },
        ],
    },
};

export const webAppNotificationScenario: Scenario = {
    repositoryPath: "dowonseo/web-app",
    title: "Move unread notification count into a shared store",
    description:
        "Moves the unread notification count from local bell state into a shared store. Adds a small API client and a socket gateway that refresh the count when notification events arrive.",
    artifact: webAppNotificationArtifact,
    author: "Jonas Reed",
    sourceBranch: "feature/shared-notification-count",
    fileList: [
        {
            path: "src/notifications/unread-store.ts",
            status: "added",
            body: addedBody(String.raw`import {
    markAllNotificationRead as markAllNotificationReadRequest,
    markNotificationRead as markNotificationReadRequest,
} from "./notification-api.js";
import type { NotificationStoreListener } from "./notification.types.js";

let unreadCount = 0;
const listenerList: NotificationStoreListener[] = [];

export function getUnreadCount(): number {
    return unreadCount;
}

export function setUnreadCount(nextCount: number): void {
    unreadCount = Math.max(0, Math.trunc(nextCount));
    publishUnreadCount();
}

export function incrementUnreadCount(delta = 1): void {
    setUnreadCount(unreadCount + delta);
}

export function decrementUnreadCount(delta = 1): void {
    setUnreadCount(unreadCount - delta);
}

export function subscribeUnreadCount(listener: NotificationStoreListener): () => void {
    listenerList.push(listener);
    listener(0);
    return () => {
        const index = listenerList.indexOf(listener);
        if (index >= 0) listenerList.splice(index, 1);
    };
}

function publishUnreadCount(): void {
    for (const listener of listenerList) {
        listener(unreadCount);
    }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
    await markNotificationReadRequest(notificationId);
    decrementUnreadCount();
}

export async function markAllNotificationRead(): Promise<void> {
    const previousCount = unreadCount;
    setUnreadCount(0);
    try {
        await markAllNotificationReadRequest();
    } catch (error) {
        setUnreadCount(previousCount);
        throw error;
    }
}`),
        },
        {
            path: "src/notifications/notification-bell.ts",
            status: "added",
            body: addedBody(String.raw`import { readNotificationPreference } from "./notification-preference.js";
import { getUnreadCount, subscribeUnreadCount } from "./unread-store.js";
import type { BellViewState } from "./notification.types.js";

export function formatBellLabel(count: number): string {
    if (count === 0) return "No unread notifications";
    if (count === 1) return "1 unread notification";
    return String(count) + " unread notifications";
}

function toBellViewState(count: number): BellViewState {
    return {
        count,
        label: formatBellLabel(count),
        visible: count > 0 && readNotificationPreference().bellEnabled,
    };
}

export function createNotificationBell(element: HTMLElement): () => void {
    const render = (count: number): void => {
        const state = toBellViewState(count);
        element.textContent = state.count > 99 ? "99+" : String(state.count);
        element.setAttribute("data-empty", state.count === 0 ? "true" : "false");
        element.setAttribute("aria-label", state.label);
        element.hidden = !state.visible;
    };
    render(getUnreadCount());
    return subscribeUnreadCount(render);
}

export function isBellVisible(count: number): boolean {
    return toBellViewState(count).visible;
}`),
        },
        {
            path: "src/notifications/notification-api.ts",
            status: "added",
            body: addedBody(String.raw`import type { NotificationCountResponse } from "./notification.types.js";

async function readJson<T>(response: Response): Promise<T> {
    if (!response.ok) {
        throw new Error("Notification request failed with status " + response.status);
    }
    return (await response.json()) as T;
}

export async function fetchUnreadCount(signal?: AbortSignal): Promise<number> {
    const response = await fetch("/api/notifications/unread-count", { signal });
    const body = await readJson<NotificationCountResponse>(response);
    return body.count;
}

export async function markNotificationRead(notificationId: string): Promise<void> {
    const encodedId = encodeURIComponent(notificationId);
    const response = await fetch("/api/notifications/" + encodedId + "/read", {
        method: "POST",
    });
    if (!response.ok) {
        throw new Error("Failed to mark notification read");
    }
}

export async function markAllNotificationRead(): Promise<void> {
    await fetch("/api/notifications/read-all", { method: "POST" });
}

export async function clearNotificationCache(): Promise<void> {
    if (typeof caches === "undefined") return;
    await caches.delete("notification-cache");
}`),
        },
        {
            path: "src/notifications/notification-gateway.ts",
            status: "added",
            body: addedBody(String.raw`import { openNotificationSocket } from "./notification-socket.js";
import { syncUnreadCount } from "./notification-sync.js";
import { decrementUnreadCount } from "./unread-store.js";
import type { NotificationEvent } from "./notification.types.js";

const RECONNECT_DELAY_MS = 1000;

function isNotificationEvent(value: unknown): value is NotificationEvent {
    if (!value || typeof value !== "object") return false;
    const event = value as { type?: unknown; notificationId?: unknown };
    if (event.type === "notification.created") return true;
    return event.type === "notification.read" && typeof event.notificationId === "string";
}

export function connectNotificationGateway(socketUrl: string): () => void {
    const socket = openNotificationSocket(socketUrl);
    socket.addEventListener("message", (messageEvent) => {
        let payload: unknown;
        try {
            payload = JSON.parse(String(messageEvent.data));
        } catch {
            return;
        }
        if (!isNotificationEvent(payload)) return;
        if (payload.type === "notification.created") {
            void syncUnreadCount();
            return;
        }
        decrementUnreadCount();
    });
    socket.addEventListener("close", () => {
        setTimeout(() => connectNotificationGateway(socketUrl), RECONNECT_DELAY_MS);
    });
    return () => {
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
            socket.close();
        }
    };
}`),
        },
        {
            path: "src/notifications/notification.types.ts",
            status: null,
            body: contextBody(String.raw`export type NotificationEventType = "notification.created" | "notification.read";

export type NotificationEvent =
    | { type: "notification.created"; notificationId: string }
    | { type: "notification.read"; notificationId: string };

export interface NotificationItem {
    id: string;
    title: string;
    readAt: string | null;
    createdAt: string;
}

export interface NotificationCountResponse {
    count: number;
}

export interface NotificationPreference {
    bellEnabled: boolean;
    desktopEnabled: boolean;
}

export type NotificationStoreListener = (count: number) => void;

export interface BellViewState {
    count: number;
    label: string;
    visible: boolean;
}

export interface NotificationListResponse {
    itemList: NotificationItem[];
    total: number;
}

export function isUnreadNotification(item: NotificationItem): boolean {
    return item.readAt === null;
}`),
        },
        {
            path: "src/notifications/notification-preference.ts",
            status: null,
            body: contextBody(String.raw`import type { NotificationPreference } from "./notification.types.js";

const STORAGE_KEY = "notification-preference";

const DEFAULT_PREFERENCE: NotificationPreference = {
    bellEnabled: true,
    desktopEnabled: false,
};

export function readNotificationPreference(): NotificationPreference {
    if (typeof localStorage === "undefined") {
        return { ...DEFAULT_PREFERENCE };
    }
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) {
        return { ...DEFAULT_PREFERENCE };
    }
    try {
        const parsed = JSON.parse(stored) as Partial<NotificationPreference>;
        return {
            bellEnabled: parsed.bellEnabled ?? DEFAULT_PREFERENCE.bellEnabled,
            desktopEnabled: parsed.desktopEnabled ?? DEFAULT_PREFERENCE.desktopEnabled,
        };
    } catch {
        return { ...DEFAULT_PREFERENCE };
    }
}

export function writeNotificationPreference(preference: NotificationPreference): void {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preference));
}`),
        },
        {
            path: "src/notifications/notification-sync.ts",
            status: null,
            body: contextBody(String.raw`import { fetchUnreadCount } from "./notification-api.js";
import { getUnreadCount, setUnreadCount } from "./unread-store.js";

export async function syncUnreadCount(): Promise<number> {
    const nextCount = await fetchUnreadCount();
    setUnreadCount(nextCount);
    return nextCount;
}

export async function refreshUnreadCountIfChanged(): Promise<boolean> {
    const previousCount = getUnreadCount();
    const nextCount = await syncUnreadCount();
    return nextCount !== previousCount;
}

export function getUnreadSummaryLabel(): string {
    const count = getUnreadCount();
    if (count === 0) return "You are all caught up";
    return String(count) + " notification waiting";
}

export function shouldShowUnreadBadge(count: number, enabled: boolean): boolean {
    return enabled && count > 0;
}

export function clearUnreadCount(): void {
    setUnreadCount(0);
}

export function hasUnreadNotification(): boolean {
    return getUnreadCount() > 0;
}`),
        },
        {
            path: "src/notifications/notification-socket.ts",
            status: null,
            body: contextBody(String.raw`const SOCKET_PROTOCOL = "proval-notifications";

export function openNotificationSocket(socketUrl: string): WebSocket {
    const socket = new WebSocket(socketUrl, SOCKET_PROTOCOL);
    socket.binaryType = "text";
    return socket;
}

export function isNotificationSocketOpen(socket: WebSocket): boolean {
    return socket.readyState === WebSocket.OPEN;
}

export function closeNotificationSocket(socket: WebSocket): void {
    if (socket.readyState === WebSocket.CLOSED) return;
    socket.close();
}

export function sendNotificationPing(socket: WebSocket, timestamp: number): boolean {
    if (!isNotificationSocketOpen(socket)) return false;
    socket.send(JSON.stringify({ type: "ping", timestamp }));
    return true;
}

export function parseSocketMessage(message: string): unknown {
    try {
        return JSON.parse(message);
    } catch {
        return null;
    }
}`),
        },
    ],
    grepList: [
        { pattern: "unreadCount" },
        { pattern: "subscribeUnreadCount" },
        { pattern: "markNotificationRead" },
        { pattern: "markAllNotificationRead" },
        { pattern: "fetchUnreadCount" },
        { pattern: "NotificationEventType" },
        { pattern: "NotificationListResponse" },
        { pattern: "setUnreadCount" },
        { pattern: "decrementUnreadCount" },
        { pattern: "openNotificationSocket" },
        { pattern: "readNotificationPreference" },
        { pattern: "createNotificationBell" },
        { pattern: "formatBellLabel" },
        { pattern: "NotificationEvent" },
    ],
    unitList: [
        {
            name: "Unread notification store",
            description:
                "Groups the shared unread count store with the bell that subscribes to it because both define how count changes reach the UI.",
            files: ["src/notifications/unread-store.ts", "src/notifications/notification-bell.ts"],
            related: [
                {
                    path: "src/notifications/notification.types.ts",
                    reason: "Defines the listener and view state contracts consumed by the store and bell.",
                },
                {
                    path: "src/notifications/notification-preference.ts",
                    reason: "Bell visibility reads the stored notification preference.",
                },
            ],
            summary:
                "The store keeps a single unread count, lets listeners subscribe and unsubscribe, and updates the count after read operations. The bell renders that count into a badge and label and hides itself when notifications are disabled or empty.",
            findingList: [
                {
                    path: "src/notifications/unread-store.ts",
                    anchor: "listener(0);",
                    severity: "problem",
                    title: "Send the current count to new subscribers",
                    verification:
                        "Checked every call to subscribeUnreadCount in the bell and gateway code. The bell renders the initial count before subscribing, then the subscriber callback immediately overwrites it with zero. Any existing unread count disappears on mount.",
                    problem:
                        "subscribeUnreadCount immediately invokes the listener with zero instead of the current unreadCount. A new subscriber therefore replaces the real badge count with an empty state.",
                    impact: "Users can see the notification badge disappear even when unread notifications exist, which hides pending work until the next event arrives.",
                    fix: "Call listener(unreadCount) during subscription and add a test with a preloaded count.",
                },
                {
                    path: "src/notifications/notification-bell.ts",
                    anchor: 'element.setAttribute("data-empty", state.count === 0 ? "true" : "false");',
                    severity: "suggestion",
                    title: "Use dataset for the empty badge flag",
                    verification:
                        "Reviewed the bell render path and the surrounding UI conventions. The data-empty flag is only read from dataset in other components, so the direct attribute call is inconsistent with the rest of the UI code.",
                    problem:
                        "The bell writes the data-empty attribute with setAttribute while the rest of the UI code reads dataset flags. Two ways of touching the same attribute make the state harder to trace.",
                    impact: "Using one access pattern keeps the attribute easy to find and avoids mismatched casing in future edits.",
                    fix: 'Assign element.dataset.empty = state.count === 0 ? "true" : "false" instead.',
                },
            ],
            ruledOut:
                "Checked whether unsubscribe removes only one listener. The index check keeps repeated cleanup callbacks harmless.",
        },
        {
            name: "Notification API client",
            description:
                "Groups the HTTP notification client because it owns response handling for unread count refresh and mark-read requests.",
            files: ["src/notifications/notification-api.ts"],
            related: [
                {
                    path: "src/notifications/notification-sync.ts",
                    reason: "Sync helper calls fetchUnreadCount and expects request failures to throw.",
                },
                {
                    path: "src/notifications/notification.types.ts",
                    reason: "Defines the unread count response shape parsed by the client.",
                },
            ],
            summary:
                "The API client wraps the unread count fetch, single notification read request, mark-all request, and cache cleanup. It validates the count response through a shared JSON helper and throws for failed single read requests.",
            findingList: [
                {
                    path: "src/notifications/notification-api.ts",
                    anchor: 'await fetch("/api/notifications/read-all", { method: "POST" });',
                    severity: "problem",
                    title: "Check the mark-all response status",
                    verification:
                        "Traced markAllNotificationRead into the store markAllNotificationRead flow. The store resets the count before the request and only restores it when the client throws. This client returns normally for any HTTP status.",
                    problem:
                        "markAllNotificationRead ignores the fetch response. A server error such as an expired session leaves the client believing the request succeeded, so the unread count stays at zero.",
                    impact: "Users see an empty badge after a failed request and miss notifications until a later refresh corrects the count.",
                    fix: "Check response.ok and throw an error when the mark-all request fails.",
                },
            ],
            ruledOut:
                "Checked whether fetchUnreadCount can return an undefined count. The shared JSON helper parses the response and the count field is used directly by the sync helper.",
        },
        {
            name: "Notification event gateway",
            description:
                "Groups the socket gateway because it connects transport events to the shared unread count store and synchronization helper.",
            files: ["src/notifications/notification-gateway.ts"],
            related: [
                {
                    path: "src/notifications/notification-socket.ts",
                    reason: "Gateway opens sockets through the shared socket helper.",
                },
                {
                    path: "src/notifications/notification-sync.ts",
                    reason: "Gateway refreshes the unread count when a created event arrives.",
                },
                {
                    path: "src/notifications/unread-store.ts",
                    reason: "Gateway decrements the shared unread count on read events.",
                },
            ],
            summary:
                "The gateway opens a notification socket, validates incoming message payloads, and routes created and read events into the unread count flow. It also schedules reconnect attempts when the socket closes.",
            findingList: [
                {
                    path: "src/notifications/notification-gateway.ts",
                    anchor: "setTimeout(() => connectNotificationGateway(socketUrl), RECONNECT_DELAY_MS);",
                    severity: "suggestion",
                    title: "Track the reconnect timer so cleanup can cancel it",
                    verification:
                        "Reviewed the cleanup returned by connectNotificationGateway and the close listener. The close handler schedules a timer without storing its id, so the cleanup only closes the current socket.",
                    problem:
                        "The close handler schedules a reconnect without keeping the timer id. If cleanup runs while a reconnect is pending, the timer still opens a new socket after the caller disposed the gateway.",
                    impact: "Stale timers can create background sockets after a component unmounts, which makes connection leaks harder to diagnose.",
                    fix: "Store the timer id, clear it during cleanup, and skip scheduling a reconnect when the gateway is disposed.",
                },
            ],
            ruledOut:
                "Checked whether malformed message payloads crash the gateway. The JSON parse and event guard both return before touching store state.",
        },
    ],
    planSummary:
        "The pull request moves the unread notification count into a shared store, adds a bell view that subscribes to that store, and adds an API client plus socket gateway so badge counts stay current after read actions and notification events.",
    reviewComment: [
        "Hi Jonas, thanks for consolidating the notification badge state into one shared store.",
        "",
        "## Overview",
        "",
        "This change introduces a shared unread count store, a bell renderer that subscribes to it, and a socket gateway that refreshes the count from server events. The API client now owns unread count and mark-read requests for the client.",
        "",
        "## Main Issues",
        "",
        "⚫️ [PROBLEM] Send the current count to new subscribers",
        "",
        "`subscribeUnreadCount` calls the listener with zero instead of the current count. Mounting the bell overrides its initial render with an empty badge. Pass `unreadCount` during subscription and cover the preloaded case in a test.",
        "",
        "`src/notifications/unread-store.ts`.",
        "",
        "⚫️ [PROBLEM] Check the mark-all response status",
        "",
        "`markAllNotificationRead` ignores the fetch response, so a failed request still leaves the store reset to zero. Check `response.ok` and throw on failure.",
        "",
        "`src/notifications/notification-api.ts`.",
        "",
        "## Additional Notes",
        "",
        "`src/notifications/notification-bell.ts`, use `dataset` for the empty badge flag to match the rest of the UI.",
        "`src/notifications/notification-gateway.ts`, keep the reconnect timer id so cleanup can cancel pending reconnects.",
        "",
        "This pull request should not be approved until the subscriber count and mark-all response issues are fixed.",
    ].join("\n"),
    thread: {
        path: "src/notifications/unread-store.ts",
        anchor: "export function subscribeUnreadCount(listener: NotificationStoreListener): () => void {",
        author: "Jonas Reed",
        question: "Should a new subscriber receive the current unread count immediately?",
        reply: "Yes. `subscribeUnreadCount` calls `listener(0)`, which overwrites the count the bell has just rendered. Call `listener(unreadCount)` instead and cover a preloaded count in a test.",
    },
    issue: {
        title: "Notification badge resets to zero when the bell mounts",
        description:
            "After the notification store change, opening the bell panel clears the badge even when unread notifications are present. The badge returns after a new notification arrives.",
        author: "Priya Shah",
        label: "bug",
        openComment:
            "Thanks for the report. `subscribeUnreadCount` in `src/notifications/unread-store.ts` sends zero to each new subscriber, so the bell shows an empty badge on mount. Passing the current `unreadCount` should fix it.",
        question: "Can we cover the preloaded count case in the bell test?",
        reply: "Yes. Call `setUnreadCount(3)` before `createNotificationBell` and check that the element shows 3. The current code fails that check because the count resets to 0.",
        relatedList: [
            { number: 212, title: "Add shared notification store for the header badge", state: "merged" },
            { number: 214, title: "Reconnect notification socket after sleep", state: "opened" },
            { number: 216, title: "Cache notification counts in the service worker", state: "closed" },
        ],
    },
};

export const webAuthRefreshRotationScenario: Scenario = {
    repositoryPath: "dowonseo/web-auth",
    title: "Rotate refresh tokens on every session refresh",
    description:
        "Adds single use refresh token rotation to the session refresh path. A successful refresh issues a new token, revokes the old record, and returns updated cookies to the browser.",
    artifact: webAuthRefreshRotationArtifact,
    author: "Nora Ellis",
    sourceBranch: "feature/refresh-token-rotation",
    fileList: [
        {
            path: "src/auth/refresh-token-store.ts",
            status: "added",
            body: addedBody(String.raw`import { createOpaqueToken, hashToken } from "./token-crypto.js";
import type { RefreshTokenRecord } from "./session.types.js";

const RECORD_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;
const recordMap = new Map<string, RefreshTokenRecord>();

export async function issueRefreshToken(sessionId: string, userId: string): Promise<RefreshTokenRecord> {
    const token = createOpaqueToken(32);
    const record: RefreshTokenRecord = {
        id: "rt-" + token.slice(0, 8),
        sessionId,
        userId,
        tokenHash: hashToken(token),
        revokedAt: null,
        expiresAt: new Date(Date.now() + RECORD_EXPIRY_MS),
    };
    recordMap.set(record.tokenHash, record);
    return { ...record, token };
}

export async function findRefreshToken(tokenHash: string): Promise<RefreshTokenRecord | undefined> {
    return recordMap.get(tokenHash);
}

export async function revokeRefreshToken(tokenHash: string): Promise<void> {
    const record = recordMap.get(tokenHash);
    if (record) {
        record.revokedAt = new Date();
    }
}

export async function rotateRefreshToken(tokenHash: string): Promise<RefreshTokenRecord> {
    const existing = await findRefreshToken(tokenHash);
    if (!existing || existing.revokedAt !== null) {
        throw new Error("Refresh token is not active");
    }
    const nextToken = await issueRefreshToken(existing.sessionId, existing.userId);
    await revokeRefreshToken(tokenHash);
    return nextToken;
}

export function countActiveRefreshToken(): number {
    let count = 0;
    for (const record of recordMap.values()) {
        if (record.revokedAt === null) count += 1;
    }
    return count;
}`),
        },
        {
            path: "src/auth/refresh-session.ts",
            status: "added",
            body: addedBody(String.raw`import { rotateRefreshToken } from "./refresh-token-store.js";
import { findSessionById } from "./session.repository.js";
import { readRefreshCookie } from "./session-cookie.js";
import { hashToken } from "./token-crypto.js";
import type { Session, SessionRefreshPayload } from "./session.types.js";

export class MissingRefreshTokenError extends Error {
    constructor() {
        super("Missing refresh token");
        this.name = "MissingRefreshTokenError";
    }
}

export async function refreshSessionFromRequest(
    request: Request,
): Promise<{ session: Session; refreshToken: string }> {
    const rawToken = readRefreshCookie(request);
    if (!rawToken) {
        throw new MissingRefreshTokenError();
    }
    const rotated = await rotateRefreshToken(hashToken(rawToken));
    const session = await findSessionById(rotated.sessionId);
    if (!session || session.userId !== rotated.userId) {
        throw new Error("Session is no longer valid");
    }
    return { session, refreshToken: rotated.token ?? "" };
}

export function buildRefreshResponsePayload(session: Session, refreshToken: string): SessionRefreshPayload {
    return {
        sessionId: session.id,
        userId: session.userId,
        expiresAt: session.expiresAt.toISOString(),
        refreshToken,
    };
}`),
        },
        {
            path: "src/auth/refresh-token.route.ts",
            status: "added",
            body: addedBody(String.raw`import {
    buildRefreshResponsePayload,
    MissingRefreshTokenError,
    refreshSessionFromRequest,
} from "./refresh-session.js";
import { buildSessionCookie, clearSessionCookie } from "./session-cookie.js";

export async function handleRefreshTokenRequest(request: Request): Promise<Response> {
    try {
        const { session, refreshToken } = await refreshSessionFromRequest(request);
        const payload = buildRefreshResponsePayload(session, refreshToken);
        const cookieHeader = "session=" + session.id + "; Path=/; HttpOnly; SameSite=Lax";
        const response = Response.json(payload);
        response.headers.append("Set-Cookie", cookieHeader);
        response.headers.append("Set-Cookie", buildRefreshTokenCookie(refreshToken));
        return response;
    } catch (error) {
        if (error instanceof MissingRefreshTokenError) {
            const response = Response.json({ error: "Missing refresh token" }, { status: 401 });
            response.headers.append("Set-Cookie", clearSessionCookie());
            return response;
        }
        return Response.json({ error: "Invalid refresh token" }, { status: 401 });
    }
}

function buildRefreshTokenCookie(refreshToken: string): string {
    return "refresh_token=" + refreshToken + "; Path=/auth; HttpOnly; Secure; SameSite=Lax";
}

export function isRefreshRequestAllowed(method: string): boolean {
    return method === "POST";
}`),
        },
        {
            path: "src/auth/refresh-token.test.ts",
            status: "added",
            body: addedBody(String.raw`import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { issueRefreshToken, revokeRefreshToken, rotateRefreshToken } from "./refresh-token-store.js";
import { hashToken } from "./token-crypto.js";

describe("refresh token rotation", () => {
    test("issues a new token and revokes the previous record", async () => {
        const first = await issueRefreshToken("session-1", "user-1");
        const second = await rotateRefreshToken(first.tokenHash);
        assert.notEqual(second.tokenHash, first.tokenHash);
        assert.equal(second.sessionId, first.sessionId);
        await assert.rejects(() => rotateRefreshToken(first.tokenHash), /not active/);
    });

    test("rejects a revoked token", async () => {
        const record = await issueRefreshToken("session-2", "user-2");
        await revokeRefreshToken(record.tokenHash);
        await assert.rejects(() => rotateRefreshToken(record.tokenHash), /not active/);
    });

    test("hashes the same raw token consistently", () => {
        const rawToken = "demo-refresh-token-value";
        assert.equal(hashToken(rawToken), hashToken(rawToken));
    });

    test("keeps session and user on the rotated record", async () => {
        const record = await issueRefreshToken("session-3", "user-3");
        const next = await rotateRefreshToken(record.tokenHash);
        assert.equal(next.sessionId, "session-3");
        assert.equal(next.userId, "user-3");
    });
});`),
        },
        {
            path: "src/auth/session.types.ts",
            status: null,
            body: contextBody(String.raw`export interface Session {
    id: string;
    userId: string;
    createdAt: Date;
    expiresAt: Date;
    userAgent: string | null;
}

export interface RefreshTokenRecord {
    id: string;
    sessionId: string;
    userId: string;
    tokenHash: string;
    token?: string;
    revokedAt: Date | null;
    expiresAt: Date;
}

export interface SessionRefreshPayload {
    sessionId: string;
    userId: string;
    expiresAt: string;
    refreshToken: string;
}

export function isSessionExpired(session: Session, now: Date): boolean {
    return session.expiresAt.getTime() <= now.getTime();
}

export function isSessionActive(session: Session, now: Date): boolean {
    return session.expiresAt.getTime() > now.getTime();
}`),
        },
        {
            path: "src/auth/token-crypto.ts",
            status: null,
            body: contextBody(String.raw`import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export function createOpaqueToken(byteCount: number): string {
    return randomBytes(byteCount).toString("base64url");
}

export function hashToken(rawToken: string): string {
    return createHash("sha256").update(rawToken).digest("hex");
}

export function safeTokenEqual(leftHash: string, rightHash: string): boolean {
    const leftBuffer = Buffer.from(leftHash, "hex");
    const rightBuffer = Buffer.from(rightHash, "hex");
    if (leftBuffer.length !== rightBuffer.length) return false;
    return timingSafeEqual(leftBuffer, rightBuffer);
}

export function tokenPrefix(rawToken: string): string {
    return rawToken.slice(0, 8);
}

export function createTokenFingerprint(rawToken: string): string {
    return hashToken(rawToken).slice(0, 12);
}

export function isOpaqueToken(value: string): boolean {
    return value.length >= 32 && /^[A-Za-z0-9_-]+$/.test(value);
}

export function tokenByteLength(rawToken: string): number {
    return Buffer.byteLength(rawToken, "utf8");
}`),
        },
        {
            path: "src/auth/session-cookie.ts",
            status: null,
            body: contextBody(String.raw`const SESSION_COOKIE = "session";
const REFRESH_COOKIE = "refresh_token";

function readCookie(request: Request, name: string): string | null {
    const cookieHeader = request.headers.get("cookie");
    if (!cookieHeader) return null;
    for (const part of cookieHeader.split(";")) {
        const [key, ...rest] = part.trim().split("=");
        if (key === name) return rest.join("=") || null;
    }
    return null;
}

export function readRefreshCookie(request: Request): string | null {
    return readCookie(request, REFRESH_COOKIE);
}

export function buildSessionCookie(sessionId: string, maxAgeSecond: number): string {
    return (
        SESSION_COOKIE +
        "=" +
        sessionId +
        "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" +
        String(maxAgeSecond)
    );
}

export function clearSessionCookie(): string {
    return SESSION_COOKIE + "=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
}`),
        },
        {
            path: "src/auth/session.repository.ts",
            status: null,
            body: contextBody(String.raw`import type { Session } from "./session.types.js";

const sessionMap = new Map<string, Session>();

export async function findSessionById(sessionId: string): Promise<Session | undefined> {
    return sessionMap.get(sessionId);
}

export async function saveSession(session: Session): Promise<void> {
    sessionMap.set(session.id, session);
}

export async function deleteSession(sessionId: string): Promise<void> {
    sessionMap.delete(sessionId);
}

export async function listSessionByUser(userId: string): Promise<Session[]> {
    return [...sessionMap.values()].filter((session) => session.userId === userId);
}

export function clearSessionStore(): void {
    sessionMap.clear();
}

export async function countSessionByUser(userId: string): Promise<number> {
    let count = 0;
    for (const session of sessionMap.values()) {
        if (session.userId === userId) count += 1;
    }
    return count;
}`),
        },
    ],
    grepList: [
        { pattern: "rotateRefreshToken" },
        { pattern: "revokeRefreshToken" },
        { pattern: "issueRefreshToken" },
        { pattern: "findRefreshToken" },
        { pattern: "hashToken" },
        { pattern: "createOpaqueToken" },
        { pattern: "readRefreshCookie" },
        { pattern: "buildSessionCookie" },
        { pattern: "clearSessionCookie" },
        { pattern: "RefreshTokenRecord" },
        { pattern: "refreshToken" },
        { pattern: "sessionId" },
        { pattern: "findSessionById" },
        { pattern: "refreshSessionFromRequest" },
        { pattern: "buildRefreshResponsePayload" },
    ],
    unitList: [
        {
            name: "Refresh token rotation store",
            description:
                "Groups the refresh token store and its tests because both define token issuance, revocation, and rotation behavior.",
            files: ["src/auth/refresh-token-store.ts", "src/auth/refresh-token.test.ts"],
            related: [
                {
                    path: "src/auth/session.types.ts",
                    reason: "Refresh token records and session fields are defined there.",
                },
                {
                    path: "src/auth/token-crypto.ts",
                    reason: "Token generation and hashing helpers are used by the store.",
                },
            ],
            summary:
                "The store issues opaque refresh tokens, maps their hashes to session records, revokes old hashes, and rotates a token by issuing a replacement before revoking the previous hash. The tests cover rotation, revoked tokens, and deterministic hashing.",
            findingList: [
                {
                    path: "src/auth/refresh-token-store.ts",
                    anchor: "const existing = await findRefreshToken(tokenHash);",
                    severity: "problem",
                    title: "Make refresh token rotation atomic",
                    verification:
                        "Traced rotateRefreshToken across concurrent calls. The active check reads the record map, then awaits issueRefreshToken before revokeRefreshToken. Two parallel requests using the same token can both pass the active check before either revocation runs.",
                    problem:
                        "Rotation reads the token record, issues a new token, and only then revokes the old record. Two concurrent refresh requests can both see an active token and each issue a replacement.",
                    impact: "A stolen or replayed refresh token can produce multiple active sessions, which defeats single use rotation and makes detection of token reuse harder.",
                    fix: "Consume the old record with one atomic compare and set before issuing the replacement, and reject when the record was already revoked.",
                },
            ],
            ruledOut:
                "Checked whether a revoked token can be rotated again. The revokedAt check rejects it before issuing a replacement.",
        },
        {
            name: "Session refresh service",
            description:
                "Groups the refresh session service because it coordinates cookie reading, token rotation, and session lookup.",
            files: ["src/auth/refresh-session.ts"],
            related: [
                {
                    path: "src/auth/session.repository.ts",
                    reason: "Session lookup validates the rotated token owner against the stored session.",
                },
                {
                    path: "src/auth/session-cookie.ts",
                    reason: "Refresh cookie parsing comes from the shared cookie helper.",
                },
            ],
            summary:
                "The refresh service reads the refresh cookie, hashes the value, rotates the stored token, validates that the owning session still matches the user, and returns a payload for the route. Missing cookies raise a typed error.",
            findingList: [
                {
                    path: "src/auth/refresh-session.ts",
                    anchor: 'return { session, refreshToken: rotated.token ?? "" };',
                    severity: "suggestion",
                    title: "Make the rotated token field required",
                    verification:
                        "Reviewed IssueRefreshToken and rotateRefreshToken return shapes. Both always include a token string, so the empty string fallback is only hiding a type gap between RefreshTokenRecord and the issued token shape.",
                    problem:
                        "The token field is optional on RefreshTokenRecord, so the service falls back to an empty string when returning the rotated token. That weakens the contract between the store and the route.",
                    impact: "A future store change that drops the token field would silently emit an empty refresh token cookie instead of failing at compile time.",
                    fix: "Return an issued token type with a required token field from issueRefreshToken and rotateRefreshToken.",
                },
            ],
            ruledOut:
                "Checked whether missing cookies produce a server error. The typed error is handled by the route as a 401 response.",
        },
        {
            name: "Refresh token route",
            description:
                "Groups the refresh route because it maps the refresh service result into response payloads and cookie headers.",
            files: ["src/auth/refresh-token.route.ts"],
            related: [
                {
                    path: "src/auth/session-cookie.ts",
                    reason: "Route sets session and refresh cookies using the shared cookie helpers.",
                },
                {
                    path: "src/auth/session.types.ts",
                    reason: "Response payload fields come from the shared session refresh type.",
                },
            ],
            summary:
                "The route handles a refresh request, builds the JSON payload, appends session and rotated refresh cookies, and returns 401 responses for missing or invalid refresh tokens.",
            findingList: [
                {
                    path: "src/auth/refresh-token.route.ts",
                    anchor: 'const cookieHeader = "session=" + session.id + "; Path=/; HttpOnly; SameSite=Lax";',
                    severity: "suggestion",
                    title: "Reuse buildSessionCookie for the session header",
                    verification:
                        "Compared the manual cookie header with buildSessionCookie in session-cookie.ts. The helper adds the Secure flag and max age that the route string omits.",
                    problem:
                        "The route builds the session cookie by hand instead of calling the existing buildSessionCookie helper. The manual value omits the Secure flag and max age used elsewhere.",
                    impact: "Cookie attributes can drift between login and refresh responses, which weakens browser security and session lifetime consistency.",
                    fix: "Call buildSessionCookie with the session lifetime and append its result instead of the manual string.",
                },
            ],
            ruledOut:
                "Checked whether a missing refresh token leaves the old cookie in place. The error branch clears the session cookie before returning.",
        },
    ],
    planSummary:
        "The pull request adds single use refresh token rotation for auth sessions. It introduces a token store, a session refresh service, a refresh route, and tests covering rotation and revoked token rejection.",
    reviewComment: [
        "Hi Nora, thanks for adding refresh token rotation and covering the basic rotation path with tests.",
        "",
        "## Overview",
        "",
        "This change adds a refresh token store, a service that rotates the token while validating the session owner, and a route that returns the refreshed payload with new cookies. Tests cover rotation, revocation, and hashing.",
        "",
        "## Main Issues",
        "",
        "⚫️ [PROBLEM] Make refresh token rotation atomic",
        "",
        "`rotateRefreshToken` reads the active record and revokes it only after issuing the next token. Two concurrent requests with the same token can both pass the active check. Consume the old record atomically before issuing the replacement.",
        "",
        "`src/auth/refresh-token-store.ts`.",
        "",
        "## Additional Notes",
        "",
        "`src/auth/refresh-session.ts`, make the rotated token required in the return type instead of falling back to an empty string.",
        "`src/auth/refresh-token.route.ts`, reuse `buildSessionCookie` so the refresh response keeps the same Secure and max age attributes as login.",
        "",
        "This pull request should not be approved until refresh token rotation is made atomic.",
    ].join("\n"),
    thread: {
        path: "src/auth/refresh-token-store.ts",
        anchor: "export async function rotateRefreshToken(tokenHash: string): Promise<RefreshTokenRecord> {",
        author: "Nora Ellis",
        question: "Should rotation consume the old record before issuing the replacement?",
        reply: "Yes. `rotateRefreshToken` issues the replacement before it revokes the old record, so two parallel calls can both pass the active check. Revoke the old record in one atomic step first, and reject the call if it was already revoked.",
    },
    issue: {
        title: "Concurrent refresh requests create two active sessions",
        description:
            "When two tabs refresh at the same time, both requests succeed and produce two different refresh tokens for the same session. Only one token should remain active after rotation.",
        author: "Owen Price",
        label: "security",
        openComment:
            "Thanks for the report. `rotateRefreshToken` in `src/auth/refresh-token-store.ts` checks the record, issues a new token, and only then revokes the old one. Parallel requests can both pass the check. Revoking the old record atomically first would leave one active token.",
        question: "Can we test two parallel rotations with the same token?",
        reply: "Yes. `src/auth/refresh-token.test.ts` only covers sequential rotation. Start two `rotateRefreshToken` calls with the same hash through `Promise.allSettled` and check that exactly one is fulfilled.",
        relatedList: [
            { number: 71, title: "Store refresh tokens with hashed values", state: "merged" },
            { number: 74, title: "Clear session cookie when refresh fails", state: "closed" },
            { number: 79, title: "Add same site cookie flags to login", state: "merged" },
        ],
    },
};

export const webAuthPasswordResetScenario: Scenario = {
    repositoryPath: "dowonseo/web-auth",
    title: "Throttle password reset requests per account",
    description:
        "Adds a fixed window limiter and service path for password reset requests. The route rejects repeated requests before any reset email is sent.",
    artifact: webAuthPasswordResetArtifact,
    author: "Nora Ellis",
    sourceBranch: "feature/password-reset-throttle",
    fileList: [
        {
            path: "src/auth/password-reset-limiter.ts",
            status: "added",
            body: addedBody(String.raw`import type { PasswordResetLimitBucket } from "./password-reset.types.js";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUEST = 5;
const bucketMap = new Map<string, PasswordResetLimitBucket>();

export function checkPasswordResetLimit(identifier: string, now: number): boolean {
    const bucket = bucketMap.get(identifier);
    if (!bucket || bucket.expiresAt <= now) {
        return true;
    }
    return bucket.count < MAX_REQUEST;
}

export function recordPasswordResetRequest(identifier: string, now: number): void {
    const bucket = bucketMap.get(identifier);
    if (!bucket || bucket.expiresAt <= now) {
        bucketMap.set(identifier, { count: 1, expiresAt: now + WINDOW_MS });
        return;
    }
    bucket.count += 1;
}

export function clearPasswordResetLimit(identifier: string): void {
    bucketMap.delete(identifier);
}

export function getPasswordResetLimitRemaining(identifier: string, now: number): number {
    const bucket = bucketMap.get(identifier);
    if (!bucket || bucket.expiresAt <= now) {
        return MAX_REQUEST;
    }
    return Math.max(0, MAX_REQUEST - bucket.count);
}`),
        },
        {
            path: "src/auth/password-reset.route.ts",
            status: "added",
            body: addedBody(String.raw`import {
    checkPasswordResetLimit,
    recordPasswordResetRequest,
} from "./password-reset-limiter.js";
import { requestPasswordReset } from "./password-reset.service.js";

interface PasswordResetBody {
    email?: unknown;
}

export async function handlePasswordResetRequest(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => ({}))) as PasswordResetBody;
    const email = typeof body.email === "string" ? body.email.trim() : "";
    if (!email) {
        return Response.json({ error: "Email required" }, { status: 400 });
    }
    const now = Date.now();
    if (!checkPasswordResetLimit(email.toLowerCase(), now)) {
        return Response.json({ error: "Too many requests" }, { status: 429 });
    }
    recordPasswordResetRequest(email, now);
    await requestPasswordReset(email);
    return new Response(null, { status: 204 });
}

export function isPasswordResetPath(pathname: string): boolean {
    return pathname === "/auth/password-reset";
}

export function passwordResetEmailFrom(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}`),
        },
        {
            path: "src/auth/password-reset.service.ts",
            status: "added",
            body: addedBody(String.raw`import { randomBytes } from "node:crypto";
import { sendPasswordResetEmail } from "./email-sender.js";
import {
    findPasswordResetToken,
    markPasswordResetTokenUsed,
    savePasswordResetToken,
} from "./password-reset.repository.js";
import { hashToken } from "./token-crypto.js";
import type { PasswordResetRecord } from "./password-reset.types.js";

const TOKEN_TTL_MS = 30 * 60 * 1000;

export async function requestPasswordReset(email: string): Promise<PasswordResetRecord> {
    const token = randomBytes(32).toString("hex");
    const record: PasswordResetRecord = {
        email: email.toLowerCase(),
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
        usedAt: null,
    };
    await savePasswordResetToken(record);
    await sendPasswordResetEmail(record.email, token);
    return record;
}

export async function consumePasswordResetToken(token: string, now: number): Promise<string | null> {
    const tokenHash = hashToken(token);
    const record = await findPasswordResetToken(tokenHash);
    if (!record || record.usedAt !== null || record.expiresAt.getTime() <= now) {
        return null;
    }
    await markPasswordResetTokenUsed(tokenHash, new Date(now));
    return record.email;
}`),
        },
        {
            path: "src/auth/password-reset.test.ts",
            status: "added",
            body: addedBody(String.raw`import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
    checkPasswordResetLimit,
    clearPasswordResetLimit,
    getPasswordResetLimitRemaining,
    recordPasswordResetRequest,
} from "./password-reset-limiter.js";

describe("password reset limiter", () => {
    test("allows requests until the window limit is reached", () => {
        clearPasswordResetLimit("demo-account-one");
        const now = 1_000_000;
        for (let index = 0; index < 5; index += 1) {
            assert.equal(checkPasswordResetLimit("demo-account-one", now), true);
            recordPasswordResetRequest("demo-account-one", now);
        }
        assert.equal(checkPasswordResetLimit("demo-account-one", now), false);
        assert.equal(getPasswordResetLimitRemaining("demo-account-one", now), 0);
    });

    test("resets the count after the window expires", () => {
        clearPasswordResetLimit("demo-account-two");
        recordPasswordResetRequest("demo-account-two", 1_000_000);
        assert.equal(checkPasswordResetLimit("demo-account-two", 1_000_000 + 15 * 60 * 1000), true);
    });

    test("clear restores the full quota", () => {
        clearPasswordResetLimit("demo-account-three");
        recordPasswordResetRequest("demo-account-three", 2_000_000);
        clearPasswordResetLimit("demo-account-three");
        assert.equal(getPasswordResetLimitRemaining("demo-account-three", 2_000_000), 5);
    });
});`),
        },
        {
            path: "src/auth/password-reset.types.ts",
            status: null,
            body: contextBody(String.raw`export interface PasswordResetLimitBucket {
    count: number;
    expiresAt: number;
}

export interface PasswordResetRecord {
    email: string;
    tokenHash: string;
    expiresAt: Date;
    usedAt: Date | null;
}

export interface PasswordResetResponse {
    requested: boolean;
    retryAfterSecond: number | null;
}

export function isPasswordResetExpired(record: PasswordResetRecord, now: Date): boolean {
    return record.expiresAt.getTime() <= now.getTime();
}

export function isPasswordResetUsable(record: PasswordResetRecord, now: Date): boolean {
    return record.usedAt === null && !isPasswordResetExpired(record, now);
}

export function resetAttemptRemaining(limit: number, count: number): number {
    if (count >= limit) return 0;
    return limit - count;
}

export function isResetEmailAllowed(value: string): boolean {
    return value.includes("@") && value.length <= 254;
}`),
        },
        {
            path: "src/auth/password-reset.repository.ts",
            status: null,
            body: contextBody(String.raw`import type { PasswordResetRecord } from "./password-reset.types.js";

const tokenRecordMap = new Map<string, PasswordResetRecord>();

export async function savePasswordResetToken(record: PasswordResetRecord): Promise<void> {
    tokenRecordMap.set(record.tokenHash, record);
}

export async function findPasswordResetToken(tokenHash: string): Promise<PasswordResetRecord | undefined> {
    return tokenRecordMap.get(tokenHash);
}

export async function markPasswordResetTokenUsed(tokenHash: string, usedAt: Date): Promise<void> {
    const record = tokenRecordMap.get(tokenHash);
    if (!record) return;
    record.usedAt = usedAt;
}

export async function deletePasswordResetToken(tokenHash: string): Promise<void> {
    tokenRecordMap.delete(tokenHash);
}

export function listPasswordResetToken(): PasswordResetRecord[] {
    return [...tokenRecordMap.values()];
}

export async function deleteExpiredPasswordResetToken(now: Date): Promise<void> {
    for (const [tokenHash, record] of tokenRecordMap) {
        if (record.expiresAt.getTime() <= now.getTime()) {
            tokenRecordMap.delete(tokenHash);
        }
    }
}`),
        },
        {
            path: "src/auth/email-sender.ts",
            status: null,
            body: contextBody(String.raw`const RESET_SUBJECT = "Reset your demo account password";

export interface EmailMessage {
    to: string;
    subject: string;
    body: string;
}

export function buildPasswordResetBody(resetToken: string): string {
    return [
        "Use the link below to choose a new password.",
        "https://example.com/reset?token=" + encodeURIComponent(resetToken),
        "The link expires in 30 minutes.",
    ].join("\n\n");
}

export async function sendPasswordResetEmail(email: string, resetToken: string): Promise<EmailMessage> {
    const message: EmailMessage = {
        to: email,
        subject: RESET_SUBJECT,
        body: buildPasswordResetBody(resetToken),
    };
    await deliverEmail(message);
    return message;
}

async function deliverEmail(message: EmailMessage): Promise<void> {
    if (!message.to.includes("@")) {
        throw new Error("Email address is invalid");
    }
}`),
        },
        {
            path: "src/auth/token-crypto.ts",
            status: null,
            body: contextBody(String.raw`import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export function createOpaqueToken(byteCount: number): string {
    return randomBytes(byteCount).toString("hex");
}

export function hashToken(rawToken: string): string {
    return createHash("sha256").update(rawToken).digest("hex");
}

export function safeTokenEqual(leftHash: string, rightHash: string): boolean {
    const leftBuffer = Buffer.from(leftHash, "hex");
    const rightBuffer = Buffer.from(rightHash, "hex");
    if (leftBuffer.length !== rightBuffer.length) return false;
    return timingSafeEqual(leftBuffer, rightBuffer);
}

export function maskTokenPrefix(rawToken: string): string {
    if (rawToken.length <= 8) return rawToken;
    return rawToken.slice(0, 8) + "...";
}

export function tokenFingerprint(rawToken: string): string {
    return hashToken(rawToken).slice(0, 12);
}

export function isValidTokenLength(rawToken: string): boolean {
    return rawToken.length === 64;
}

export function tokenHashPrefix(tokenHash: string): string {
    return tokenHash.slice(0, 8);
}`),
        },
    ],
    grepList: [
        { pattern: "PasswordReset" },
        { pattern: "checkPasswordResetLimit" },
        { pattern: "recordPasswordResetRequest" },
        { pattern: "clearPasswordResetLimit" },
        { pattern: "getPasswordResetLimitRemaining" },
        { pattern: "handlePasswordResetRequest" },
        { pattern: "requestPasswordReset" },
        { pattern: "consumePasswordResetToken" },
        { pattern: "sendPasswordResetEmail" },
        { pattern: "savePasswordResetToken" },
        { pattern: "findPasswordResetToken" },
        { pattern: "markPasswordResetTokenUsed" },
        { pattern: "PasswordResetLimitBucket" },
        { pattern: "PasswordResetRecord" },
        { pattern: "MAX_REQUEST" },
        { pattern: "WINDOW_MS" },
    ],
    unitList: [
        {
            name: "Password reset limiter",
            description:
                "Groups the fixed window limiter and its tests because both define when a reset request is allowed or rejected.",
            files: ["src/auth/password-reset-limiter.ts", "src/auth/password-reset.test.ts"],
            related: [
                {
                    path: "src/auth/password-reset.types.ts",
                    reason: "Limit buckets and remaining quota types are defined there.",
                },
            ],
            summary:
                "The limiter stores per identifier request buckets with a fifteen minute window and a five request cap. It checks remaining quota, records attempts, clears a bucket, and returns the remaining count. Tests cover the cap, expiry, and explicit clear.",
            findingList: [
                {
                    path: "src/auth/password-reset-limiter.ts",
                    anchor: "const bucketMap = new Map<string, PasswordResetLimitBucket>();",
                    severity: "problem",
                    title: "Prune expired limiter buckets",
                    verification:
                        "Checked every write and delete path for bucketMap. Expired buckets are only replaced when the same identifier returns, so identifiers that appear once remain in memory indefinitely.",
                    problem:
                        "The limiter stores one bucket per identifier and never removes expired entries. A stream of unique email addresses or client keys grows the map without bound.",
                    impact: "An attacker can send requests with many distinct identifiers and gradually exhaust server memory.",
                    fix: "Remove expired buckets during record checks or maintain an expiry index that sweeps buckets on a timer.",
                },
            ],
            ruledOut:
                "Checked whether the limit check allows one extra request. The cap check runs before recording, so the fifth request is accepted and the sixth is rejected.",
        },
        {
            name: "Password reset route",
            description:
                "Groups the HTTP route because it validates the email body and calls the limiter before the reset service.",
            files: ["src/auth/password-reset.route.ts"],
            related: [
                {
                    path: "src/auth/password-reset-limiter.ts",
                    reason: "Route calls the limiter check and record helpers with the normalized email key.",
                },
                {
                    path: "src/auth/password-reset.service.ts",
                    reason: "Route delegates reset token creation and email delivery to the service.",
                },
            ],
            summary:
                "The route parses a JSON body, rejects missing email values, checks the limiter, records the request, and delegates reset creation to the service. It returns 204 on success and 429 when the limit is exceeded.",
            findingList: [
                {
                    path: "src/auth/password-reset.route.ts",
                    anchor: "recordPasswordResetRequest(email, now);",
                    severity: "problem",
                    title: "Record reset attempts with the normalized email",
                    verification:
                        "Compared the limiter check and record calls in the route. The check uses email.toLowerCase while the record call uses the original trimmed email. Mixed case addresses create a different bucket on every casing.",
                    problem:
                        "The limit check normalizes the email to lowercase but the record call stores the original casing. Changing letter case creates separate buckets and bypasses the threshold.",
                    impact: "A caller can send unlimited reset emails for one account by varying the case of the address.",
                    fix: "Compute the normalized email once and pass that value to both the limiter check and the record call.",
                },
            ],
            ruledOut:
                "Checked whether malformed JSON crashes the route. The parse catch returns an empty body and the missing email branch returns 400.",
        },
        {
            name: "Password reset service",
            description:
                "Groups the reset service because it creates token records, sends reset mail, and consumes reset tokens.",
            files: ["src/auth/password-reset.service.ts"],
            related: [
                {
                    path: "src/auth/password-reset.repository.ts",
                    reason: "Service saves, loads, and marks reset token records through the repository.",
                },
                {
                    path: "src/auth/email-sender.ts",
                    reason: "Service sends the reset email with the generated token.",
                },
                {
                    path: "src/auth/token-crypto.ts",
                    reason: "Service hashes reset tokens and should reuse the shared token generator.",
                },
            ],
            summary:
                "The service generates a reset token, stores its hash with an expiry, sends a reset email, and consumes unused unexpired tokens by marking them used.",
            findingList: [
                {
                    path: "src/auth/password-reset.service.ts",
                    anchor: 'const token = randomBytes(32).toString("hex");',
                    severity: "suggestion",
                    title: "Reuse createOpaqueToken for reset tokens",
                    verification:
                        "Compared the inline randomBytes call with createOpaqueToken in token-crypto.ts. Both produce a hex token from secure random bytes, and the helper is already imported by other auth modules.",
                    problem:
                        "The service builds reset tokens with an inline randomBytes call while token-crypto.ts already exposes createOpaqueToken for the same purpose.",
                    impact: "Using one token helper keeps token encoding consistent and makes future format changes apply to every auth flow.",
                    fix: "Call createOpaqueToken(32) from token-crypto.ts instead of formatting randomBytes locally.",
                },
            ],
            ruledOut:
                "Checked whether a consumed token can be reused. The consume path returns null when usedAt is set before marking the record used.",
        },
    ],
    planSummary:
        "The pull request adds throttling for password reset requests. It introduces a fixed window limiter, a route that validates email input and applies the limit, a service that stores and sends reset tokens, and limiter tests.",
    reviewComment: [
        "Hi Nora, thanks for adding password reset throttling and tests for the limiter window.",
        "",
        "## Overview",
        "",
        "This change adds a fixed window limiter for reset requests, a route that validates email input, and a service that creates and consumes reset tokens. Tests cover the cap, expiry, and clear behavior.",
        "",
        "## Main Issues",
        "",
        "⚫️ [PROBLEM] Prune expired limiter buckets",
        "",
        "The limiter map keeps every identifier bucket after its window expires. A stream of unique addresses grows memory without bound. Prune expired buckets or keep an expiry index.",
        "",
        "`src/auth/password-reset-limiter.ts`.",
        "",
        "⚫️ [PROBLEM] Record reset attempts with the normalized email",
        "",
        "The route checks the lowercase email but records the original casing. Mixed case addresses bypass the limit. Normalize once and use the same key for both calls.",
        "",
        "`src/auth/password-reset.route.ts`.",
        "",
        "## Additional Notes",
        "",
        "`src/auth/password-reset.service.ts`, reuse `createOpaqueToken` instead of calling `randomBytes` inline.",
        "",
        "This pull request should not be approved until the limiter retention and email normalization issues are fixed.",
    ].join("\n"),
    thread: {
        path: "src/auth/password-reset.route.ts",
        anchor: "recordPasswordResetRequest(email, now);",
        author: "Nora Ellis",
        question: "Should the limiter key be normalized before both calls?",
        reply: "Yes. The check uses `email.toLowerCase()` but the record call keeps the original casing, so mixed case requests do not count toward the checked bucket. Normalize the email once and pass that value to both calls.",
    },
    issue: {
        title: "Password reset emails can be requested without a limit",
        description:
            "Changing the letter case of an email address lets the same account request reset emails past the configured limit. Repeated requests should share one bucket.",
        author: "Owen Price",
        label: "bug",
        openComment:
            "Thanks for the report. `src/auth/password-reset.route.ts` checks the lowercase address but records the original casing, so mixed case requests land in different buckets. Using one normalized key for both calls should fix it.",
        question: "Could we add a test for mixed case email addresses?",
        reply: "Yes. `src/auth/password-reset.test.ts` calls the limiter directly, so it misses the mismatch in the route. Send five mixed case requests through `handlePasswordResetRequest`, then check that the sixth returns 429.",
        relatedList: [
            { number: 72, title: "Add password reset token repository", state: "merged" },
            { number: 76, title: "Send reset email with expiry copy", state: "closed" },
            { number: 81, title: "Limit login attempts per account", state: "opened" },
        ],
    },
};

export const expenseBudgetAlertScenario: Scenario = {
    repositoryPath: "somedude/expense-tracker",
    title: "Add monthly budget overrun alerts",
    description:
        "Adds a budget alert calculator and service that compares monthly spending with each category budget. A scheduled job runs the check and sends alert messages for categories over their limit.",
    artifact: expenseBudgetAlertArtifact,
    author: "Tariq Walsh",
    sourceBranch: "feature/budget-overrun-alert",
    fileList: [
        {
            path: "expense_tracker/budget/alert.py",
            status: "added",
            body: addedBody(String.raw`from dataclasses import dataclass
from decimal import Decimal
from expense_tracker.budget.model import Budget


@dataclass(frozen=True)
class BudgetAlert:
    category: str
    limit_amount: Decimal
    spent_amount: Decimal
    overrun_amount: Decimal
    ratio: float


def build_budget_alert(budget: Budget, spent_amount: Decimal) -> BudgetAlert | None:
    if spent_amount <= budget.limit_amount:
        return None
    overrun_amount = spent_amount - budget.limit_amount
    ratio = float(spent_amount / budget.limit_amount)
    return BudgetAlert(
        category=budget.category,
        limit_amount=budget.limit_amount,
        spent_amount=spent_amount,
        overrun_amount=overrun_amount,
        ratio=ratio,
    )


def describe_budget_alert(alert: BudgetAlert) -> str:
    percent = round((alert.ratio - 1) * 100, 1)
    return f"{alert.category} is over budget by {alert.overrun_amount} ({percent}% over)"


def is_severe_alert(alert: BudgetAlert) -> bool:
    return alert.ratio >= 1.25`),
        },
        {
            path: "expense_tracker/budget/alert_service.py",
            status: "added",
            body: addedBody(String.raw`from decimal import Decimal
from expense_tracker.budget.alert import BudgetAlert, build_budget_alert, describe_budget_alert
from expense_tracker.expense.repository import ExpenseRepository
from expense_tracker.notification.notifier import AlertNotifier


class BudgetAlertService:
    def __init__(self, repository: ExpenseRepository, notifier: AlertNotifier) -> None:
        self.repository = repository
        self.notifier = notifier

    def check_month(self, month: str) -> list[BudgetAlert]:
        alert_list: list[BudgetAlert] = []
        for budget in self.repository.list_budget(month):
            spent_amount = self.repository.sum_expense(budget.category, month)
            alert = build_budget_alert(budget, spent_amount)
            if alert is None:
                continue
            self.notifier.send(describe_budget_alert(alert))
            alert_list.append(alert)
        return alert_list

    def total_overrun(self, alert_list: list[BudgetAlert]) -> Decimal:
        total = Decimal("0")
        for alert in alert_list:
            total += alert.overrun_amount
        return total

    def count_severe_alert(self, alert_list: list[BudgetAlert]) -> int:
        return sum(1 for alert in alert_list if alert.ratio >= 1.25)`),
        },
        {
            path: "expense_tracker/budget/monthly_job.py",
            status: "added",
            body: addedBody(String.raw`from datetime import date
from expense_tracker.budget.alert import BudgetAlert
from expense_tracker.budget.alert_service import BudgetAlertService
from expense_tracker.budget.period import month_key_for


def should_run_monthly_check(today: date, last_run_month: str | None) -> bool:
    return last_run_month != month_key_for(today)


def run_monthly_budget_check(service: BudgetAlertService, today: date) -> list[BudgetAlert]:
    month = month_key_for(today)
    return service.check_month(month)


def run_first_day_budget_check(
    service: BudgetAlertService,
    today: date,
    last_run_month: str | None,
) -> list[BudgetAlert]:
    if today.day != 1:
        return []
    if not should_run_monthly_check(today, last_run_month):
        return []
    return run_monthly_budget_check(service, today)


def describe_job_run(today: date, alert_list: list[BudgetAlert]) -> str:
    month = month_key_for(today)
    return "budget check for " + month + " produced " + str(len(alert_list)) + " alerts"`),
        },
        {
            path: "expense_tracker/budget/test_budget_alert.py",
            status: "added",
            body: addedBody(String.raw`import unittest
from decimal import Decimal
from expense_tracker.budget.alert import build_budget_alert, describe_budget_alert, is_severe_alert
from expense_tracker.budget.model import Budget


class BudgetAlertTest(unittest.TestCase):
    def test_no_alert_below_limit(self) -> None:
        budget = Budget(category="food", month="2026-04", limit_amount=Decimal("400.00"))
        alert = build_budget_alert(budget, Decimal("380.00"))
        self.assertIsNone(alert)

    def test_builds_alert_over_limit(self) -> None:
        budget = Budget(category="travel", month="2026-04", limit_amount=Decimal("200.00"))
        alert = build_budget_alert(budget, Decimal("250.00"))
        self.assertIsNotNone(alert)
        self.assertEqual(alert.overrun_amount, Decimal("50.00"))
        self.assertAlmostEqual(alert.ratio, 1.25)
        self.assertTrue(is_severe_alert(alert))

    def test_describes_alert(self) -> None:
        budget = Budget(category="food", month="2026-04", limit_amount=Decimal("100.00"))
        alert = build_budget_alert(budget, Decimal("120.00"))
        self.assertIsNotNone(alert)
        text = describe_budget_alert(alert)
        self.assertIn("food", text)
        self.assertIn("20.0%", text)


if __name__ == "__main__":
    unittest.main()`),
        },
        {
            path: "expense_tracker/budget/model.py",
            status: null,
            body: contextBody(String.raw`from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class Budget:
    category: str
    month: str
    limit_amount: Decimal

    def __post_init__(self) -> None:
        if self.limit_amount < Decimal("0"):
            raise ValueError("Budget limit cannot be negative")
        if not self.category.strip():
            raise ValueError("Budget category is required")

    def remaining(self, spent_amount: Decimal) -> Decimal:
        return self.limit_amount - spent_amount

    def is_exceeded(self, spent_amount: Decimal) -> bool:
        return spent_amount > self.limit_amount


def budget_period_label(month: str, category: str) -> str:
    return month + ":" + category


def format_limit(amount: Decimal) -> str:
    return str(amount.quantize(Decimal("0.01")))


def limit_is_positive(limit_amount: Decimal) -> bool:
    return limit_amount > Decimal("0")`),
        },
        {
            path: "expense_tracker/expense/repository.py",
            status: null,
            body: contextBody(String.raw`from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from expense_tracker.budget.model import Budget


@dataclass(frozen=True)
class Expense:
    category: str
    amount: Decimal
    spent_on: date
    memo: str


class ExpenseRepository:
    def __init__(self) -> None:
        self.budget_list: list[Budget] = []
        self.expense_list: list[Expense] = []

    def list_budget(self, month: str) -> list[Budget]:
        return [budget for budget in self.budget_list if budget.month == month]

    def sum_expense(self, category: str, month: str) -> Decimal:
        total = Decimal("0")
        for expense in self.expense_list:
            if expense.category == category and expense.spent_on.strftime("%Y-%m") == month:
                total += expense.amount
        return total

    def add_expense(self, expense: Expense) -> None:
        self.expense_list.append(expense)`),
        },
        {
            path: "expense_tracker/notification/notifier.py",
            status: null,
            body: contextBody(String.raw`from typing import Protocol


class AlertNotifier(Protocol):
    def send(self, message: str) -> None:
        ...


class RecordingNotifier:
    def __init__(self) -> None:
        self.message_list: list[str] = []

    def send(self, message: str) -> None:
        self.message_list.append(message)

    def latest_message(self) -> str | None:
        if not self.message_list:
            return None
        return self.message_list[-1]

    def clear(self) -> None:
        self.message_list.clear()


def format_alert_subject(month: str) -> str:
    return "Budget alert for " + month


def format_quiet_summary(month: str) -> str:
    return "All budgets are within limits for " + month`),
        },
        {
            path: "expense_tracker/budget/period.py",
            status: null,
            body: contextBody(String.raw`from datetime import date


def month_key_for(day: date) -> str:
    return day.strftime("%Y-%m")


def previous_month_key(day: date) -> str:
    if day.month == 1:
        return str(day.year - 1) + "-12"
    return str(day.year) + "-" + str(day.month - 1).zfill(2)


def is_valid_month_key(value: str) -> bool:
    parts = value.split("-")
    if len(parts) != 2:
        return False
    if not parts[0].isdigit() or not parts[1].isdigit():
        return False
    month = int(parts[1])
    return 1 <= month <= 12


def month_label(value: str) -> str:
    if not is_valid_month_key(value):
        return value
    year, month = value.split("-")
    return month + "/" + year


def month_start(value: str) -> str:
    return value + "-01"`),
        },
    ],
    grepList: [
        { pattern: "build_budget_alert" },
        { pattern: "describe_budget_alert" },
        { pattern: "BudgetAlert" },
        { pattern: "limit_amount" },
        { pattern: "spent_amount" },
        { pattern: "overrun_amount" },
        { pattern: "check_month" },
        { pattern: "list_budget" },
        { pattern: "sum_expense" },
        { pattern: "month_key_for" },
        { pattern: "AlertNotifier" },
        { pattern: "notifier" },
        { pattern: "BudgetAlertService" },
        { pattern: "run_monthly_budget_check" },
        { pattern: "test_builds_alert_over_limit" },
        { pattern: "remaining" },
    ],
    unitList: [
        {
            name: "Budget alert calculation",
            description:
                "Groups the alert calculator and its tests because both define overrun amounts, ratios, and alert text.",
            files: ["expense_tracker/budget/alert.py", "expense_tracker/budget/test_budget_alert.py"],
            related: [
                {
                    path: "expense_tracker/budget/model.py",
                    reason: "Budget fields and zero limit validation are defined there.",
                },
            ],
            summary:
                "The alert module compares spent totals with budget limits, builds an alert object above the threshold, and formats a short description with the overrun and percentage. Tests cover within limit, over limit, and text formatting.",
            findingList: [
                {
                    path: "expense_tracker/budget/alert.py",
                    anchor: "ratio = float(spent_amount / budget.limit_amount)",
                    severity: "problem",
                    title: "Handle a zero budget limit without dividing by zero",
                    verification:
                        "Checked Budget validation in model.py and the alert builder. The model only rejects negative limits, so a zero limit reaches build_budget_alert and the ratio division raises ZeroDivisionError whenever spending is positive.",
                    problem:
                        "build_budget_alert divides by budget.limit_amount before checking for a zero limit. A zero limit with any spending crashes the calculation instead of producing an alert.",
                    impact: "One zero limit budget prevents the monthly job from reporting overruns for every category in the same run.",
                    fix: "Short circuit when limit_amount is zero and report the full spent amount as overrun with a bounded ratio or skip the ratio display.",
                },
            ],
            ruledOut:
                "Checked whether spending exactly at the limit raises an alert. The comparison returns None when spent equals limit.",
        },
        {
            name: "Budget alert service",
            description: "Groups the service that loads monthly budgets, sums spending, and sends alert notifications.",
            files: ["expense_tracker/budget/alert_service.py"],
            related: [
                {
                    path: "expense_tracker/expense/repository.py",
                    reason: "Service reads budgets and sums expenses through the repository.",
                },
                {
                    path: "expense_tracker/notification/notifier.py",
                    reason: "Service delivers alert text through the notifier protocol.",
                },
                {
                    path: "expense_tracker/budget/alert.py",
                    reason: "Alert construction and message formatting live in the alert module.",
                },
            ],
            summary:
                "The service iterates monthly budgets, sums spent amounts per category, builds alerts, sends each message through the notifier, and totals overrun amounts. It counts severe alerts above a ratio threshold.",
            findingList: [
                {
                    path: "expense_tracker/budget/alert_service.py",
                    anchor: "self.notifier.send(describe_budget_alert(alert))",
                    severity: "suggestion",
                    title: "Build all alerts before sending notifications",
                    verification:
                        "Reviewed check_month ordering. Notifications are sent inside the loop before later categories are loaded, so a repository error on a later budget leaves earlier alerts already delivered.",
                    problem:
                        "The service sends each notification inside the budget loop. If a later category raises an error, earlier alerts have already been delivered while the method never returns a complete result.",
                    impact: "A half completed run produces partial notifications and no alert list, which makes reruns duplicate some messages.",
                    fix: "Collect all alerts first and send notifications after the loop completes.",
                },
            ],
            ruledOut:
                "Checked whether total_overrun mutates alert amounts. It uses a new Decimal accumulator and leaves each alert unchanged.",
        },
        {
            name: "Monthly budget job",
            description: "Groups the scheduled job entry points that decide when to run the monthly budget check.",
            files: ["expense_tracker/budget/monthly_job.py"],
            related: [
                {
                    path: "expense_tracker/budget/period.py",
                    reason: "Job derives month keys and validates period strings through the period helpers.",
                },
                {
                    path: "expense_tracker/budget/alert_service.py",
                    reason: "Job calls the alert service to run the monthly check.",
                },
            ],
            summary:
                "The job module decides whether a month check already ran, runs the budget check for the current month, and gates the first day trigger on the stored last run month. It also builds a short run summary.",
            findingList: [
                {
                    path: "expense_tracker/budget/monthly_job.py",
                    anchor: "return service.check_month(month)",
                    severity: "suggestion",
                    title: "Pass the month key explicitly from the scheduler",
                    verification:
                        "Reviewed the job entry points and period helpers. The month key is derived from today inside the job while callers already track last_run_month as a string.",
                    problem:
                        "run_monthly_budget_check derives the month from today instead of accepting a month key. Replaying a missed run for another month is not possible without changing the system date.",
                    impact: "Explicit month input would make reruns and tests clearer because the period is part of the request rather than implicit clock state.",
                    fix: "Accept an optional month key argument and default it to month_key_for(today) only for scheduled calls.",
                },
            ],
            ruledOut:
                "Checked whether the first day check can run twice in one day. The last_run_month comparison prevents a second run in the same month.",
        },
    ],
    planSummary:
        "The pull request adds monthly budget overrun alerts for the expense tracker. It introduces alert calculation and tests, an alert service that reads budgets and sends notifications, and a monthly job that triggers checks for the active period.",
    reviewComment: [
        "Hi Tariq, thanks for adding monthly budget alerts and tests for the overrun calculation.",
        "",
        "## Overview",
        "",
        "This change adds a budget alert calculator, a service that checks monthly budgets and sends notifications, and a monthly job entry point. Tests cover within limit, over limit, and message formatting.",
        "",
        "## Main Issues",
        "",
        "⚫️ [PROBLEM] Handle a zero budget limit without dividing by zero",
        "",
        "`build_budget_alert` divides by `limit_amount` while the budget model allows zero limits. Any spending against a zero limit raises `ZeroDivisionError` and stops the whole monthly run. Short circuit zero limits and report the full spent amount as overrun.",
        "",
        "`expense_tracker/budget/alert.py`.",
        "",
        "## Additional Notes",
        "",
        "`expense_tracker/budget/alert_service.py`, collect alerts before sending notifications so a later error does not leave partial messages.",
        "`expense_tracker/budget/monthly_job.py`, accept the month key explicitly so missed runs can be replayed.",
        "",
        "This pull request should not be approved until the zero limit case is handled.",
    ].join("\n"),
    thread: {
        path: "expense_tracker/budget/alert.py",
        anchor: "ratio = float(spent_amount / budget.limit_amount)",
        author: "Tariq Walsh",
        question: "Should a zero budget limit produce an alert instead of dividing by zero?",
        reply: "Yes. `Budget` only rejects negative limits, so a zero limit with any spending raises `ZeroDivisionError` here. Handle that case before the division and report the full spent amount as the overrun.",
    },
    issue: {
        title: "Monthly budget check stops when a category has a zero limit",
        description:
            "Running the monthly budget check with a zero amount budget raises a division error and no alerts are sent for other categories. A zero limit should still produce an overrun alert.",
        author: "Jules Bennett",
        label: "bug",
        openComment:
            "Thanks for the report. `build_budget_alert` in `expense_tracker/budget/alert.py` divides by the limit without a zero check. The error stops `check_month` before it reaches the remaining categories. Handling a zero limit before the division should fix both problems.",
        question: "Can we add a test for a zero limit budget with spending?",
        reply: "Yes. `expense_tracker/budget/test_budget_alert.py` has no zero limit case. Use a limit of 0.00 with spending of 50.00 and check that `overrun_amount` is 50.00.",
        relatedList: [
            { number: 31, title: "Add category budgets for each month", state: "merged" },
            { number: 33, title: "Send notification when a budget is exceeded", state: "closed" },
            { number: 35, title: "Schedule monthly reports on the first day", state: "opened" },
        ],
    },
};

export const expenseCsvImportScenario: Scenario = {
    repositoryPath: "somedude/expense-tracker",
    title: "Add transaction CSV import for expense uploads",
    description:
        "Adds a CSV import path for expense transactions. The browser posts a file to the import route, the parser converts rows into expense records, and the repository stores the accepted rows.",
    artifact: expenseCsvImportArtifact,
    author: "Tariq Walsh",
    sourceBranch: "feature/transaction-csv-import",
    fileList: [
        {
            path: "expense_tracker/import/csv_importer.py",
            status: "added",
            body: addedBody(String.raw`from csv import DictReader
from datetime import datetime
from decimal import Decimal, InvalidOperation
from io import StringIO
from expense_tracker.expense.model import Expense
from expense_tracker.expense.repository import ExpenseRepository
from expense_tracker.import.csv_format import DATE_FORMAT, REQUIRED_COLUMN_LIST
from expense_tracker.import.import_error import CsvImportError


def validate_header(fieldname_list: list[str] | None) -> None:
    if not fieldname_list:
        raise CsvImportError("CSV file has no header row")
    missing_list = [column for column in REQUIRED_COLUMN_LIST if column not in fieldname_list]
    if missing_list:
        raise CsvImportError("Missing required columns: " + ", ".join(missing_list))


def parse_expense_row(row: dict[str, str]) -> Expense:
    spent_on = datetime.strptime((row.get("date") or "").strip(), DATE_FORMAT).date()
    amount = Decimal((row.get("amount") or "").strip())
    category = (row.get("category") or "").strip()
    if amount <= Decimal("0") or not category:
        raise ValueError("Row has an invalid amount or category")
    return Expense(
        category=category,
        amount=amount,
        spent_on=spent_on,
        memo=(row.get("memo") or "").strip(),
    )


def import_expense_csv(csv_text: str, repository: ExpenseRepository) -> int:
    reader = DictReader(StringIO(csv_text))
    validate_header(reader.fieldnames)
    imported_count = 0
    for row in reader:
        try:
            expense = parse_expense_row(row)
        except (InvalidOperation, ValueError):
            continue
        repository.add_expense(expense)
        imported_count += 1
    return imported_count`),
        },
        {
            path: "expense_tracker/import/import_route.py",
            status: "added",
            body: addedBody(String.raw`from expense_tracker.expense.repository import ExpenseRepository
from expense_tracker.import.csv_importer import import_expense_csv
from expense_tracker.import.import_error import CsvImportError
from expense_tracker.import.import_limits import MAX_IMPORT_BYTES


async def import_transaction_csv(request) -> dict[str, object]:
    form = await request.form()
    upload = form["file"]
    csv_text = (await upload.read()).decode("utf-8")
    repository = ExpenseRepository()
    try:
        imported_count = import_expense_csv(csv_text, repository)
    except CsvImportError as error:
        return {"error": str(error), "imported": 0}
    return {"imported": imported_count, "total": repository.total_amount()}


def allowed_import_type(content_type: str | None) -> bool:
    if not content_type:
        return False
    return content_type.startswith("text/csv") or content_type.startswith("application/csv")


def import_limit_label() -> str:
    return "Maximum upload size is " + str(MAX_IMPORT_BYTES) + " bytes"


def upload_filename(form_file) -> str:
    name = getattr(form_file, "filename", "") or ""
    return name.rsplit("/", 1)[-1]`),
        },
        {
            path: "expense_tracker/expense/repository.py",
            status: "added",
            body: addedBody(String.raw`from decimal import Decimal
from expense_tracker.expense.model import Expense


class ExpenseRepository:
    def __init__(self) -> None:
        self.expense_list: list[Expense] = []

    def add_expense(self, expense: Expense) -> None:
        self.expense_list.append(expense)

    def list_expense(self) -> list[Expense]:
        return list(self.expense_list)

    def total_amount(self) -> Decimal:
        total = Decimal("0")
        for expense in self.expense_list:
            total += expense.amount
        return total

    def find_by_category(self, category: str) -> list[Expense]:
        return [expense for expense in self.expense_list if expense.category == category]

    def clear(self) -> None:
        self.expense_list.clear()

    def remove_last_expense(self) -> Expense | None:
        if not self.expense_list:
            return None
        return self.expense_list.pop()

    def count_expense(self) -> int:
        return len(self.expense_list)`),
        },
        {
            path: "expense_tracker/import/test_csv_importer.py",
            status: "added",
            body: addedBody(String.raw`import unittest
from decimal import Decimal
from expense_tracker.expense.repository import ExpenseRepository
from expense_tracker.import.csv_importer import import_expense_csv, parse_expense_row, validate_header
from expense_tracker.import.import_error import CsvImportError


class CsvImporterTest(unittest.TestCase):
    def test_valid_csv_is_imported(self) -> None:
        csv_text = "date,category,amount,memo\n2026-04-02,food,12.50,Lunch"
        repository = ExpenseRepository()
        count = import_expense_csv(csv_text, repository)
        self.assertEqual(count, 1)
        self.assertEqual(repository.total_amount(), Decimal("12.50"))

    def test_parse_expense_row_reads_fields(self) -> None:
        row = {"date": "2026-04-03", "category": "travel", "amount": "40.00", "memo": "Train"}
        expense = parse_expense_row(row)
        self.assertEqual(expense.category, "travel")
        self.assertEqual(expense.amount, Decimal("40.00"))
        self.assertEqual(expense.memo, "Train")

    def test_missing_columns_raise_import_error(self) -> None:
        with self.assertRaises(CsvImportError):
            validate_header(["date", "category"])

    def test_invalid_amount_is_rejected(self) -> None:
        row = {"date": "2026-04-03", "category": "travel", "amount": "-5", "memo": ""}
        with self.assertRaises(ValueError):
            parse_expense_row(row)


if __name__ == "__main__":
    unittest.main()`),
        },
        {
            path: "expense_tracker/expense/model.py",
            status: null,
            body: contextBody(String.raw`from dataclasses import dataclass
from datetime import date
from decimal import Decimal


@dataclass(frozen=True)
class Expense:
    category: str
    amount: Decimal
    spent_on: date
    memo: str

    def month_key(self) -> str:
        return self.spent_on.strftime("%Y-%m")

    def is_positive(self) -> bool:
        return self.amount > Decimal("0")


def expense_label(expense: Expense) -> str:
    return expense.spent_on.isoformat() + " " + expense.category


def normalize_memo(memo: str) -> str:
    return memo.strip()[:200]


def expense_month_key(expense: Expense) -> str:
    return expense.spent_on.strftime("%Y-%m")


def expense_total(expense_list: list[Expense]) -> Decimal:
    total = Decimal("0")
    for expense in expense_list:
        total += expense.amount
    return total


def expense_category_list(expense_list: list[Expense]) -> list[str]:
    return sorted({expense.category for expense in expense_list})`),
        },
        {
            path: "expense_tracker/import/csv_format.py",
            status: null,
            body: contextBody(String.raw`DATE_FORMAT = "%Y-%m-%d"
REQUIRED_COLUMN_LIST = ("date", "category", "amount", "memo")


def build_expense_csv_row(date: str, category: str, amount: str, memo: str) -> str:
    escaped_list = [escape_csv_cell(value) for value in (date, category, amount, memo)]
    return ",".join(escaped_list)


def escape_csv_cell(value: str) -> str:
    if any(char in value for char in (",", "\"", "\n")):
        return "\"" + value.replace("\"", "\"\"") + "\""
    return value


def csv_header_line() -> str:
    return ",".join(REQUIRED_COLUMN_LIST)


def is_csv_column_name(value: str) -> bool:
    return value in REQUIRED_COLUMN_LIST


def parse_header_line(line: str) -> list[str]:
    return [part.strip() for part in line.split(",")]


def has_required_columns(fieldname_list: list[str]) -> bool:
    return all(column in fieldname_list for column in REQUIRED_COLUMN_LIST)


def format_csv_date(value: str) -> str:
    return value.strip()`),
        },
        {
            path: "expense_tracker/import/import_limits.py",
            status: null,
            body: contextBody(String.raw`MAX_IMPORT_BYTES = 2 * 1024 * 1024
MAX_ROW_COUNT = 5000
ALLOWED_EXTENSION_LIST = (".csv",)


def max_row_count_label() -> str:
    return "A single import accepts at most " + str(MAX_ROW_COUNT) + " rows"


def upload_size_label() -> str:
    return "Uploaded CSV files must be " + str(MAX_IMPORT_BYTES) + " bytes or smaller"


def has_allowed_extension(filename: str) -> bool:
    lower_name = filename.lower()
    return any(lower_name.endswith(extension) for extension in ALLOWED_EXTENSION_LIST)


def clamp_row_count(row_count: int) -> int:
    return max(0, min(row_count, MAX_ROW_COUNT))


def is_within_row_limit(row_count: int) -> bool:
    return 0 <= row_count <= MAX_ROW_COUNT


def is_within_size_limit(byte_count: int) -> bool:
    return 0 <= byte_count <= MAX_IMPORT_BYTES


def extension_for(filename: str) -> str:
    index = filename.rfind(".")
    if index < 0:
        return ""
    return filename[index:].lower()`),
        },
        {
            path: "expense_tracker/import/import_error.py",
            status: null,
            body: contextBody(String.raw`class CsvImportError(ValueError):
    def __init__(self, message: str, row_number: int | None = None) -> None:
        super().__init__(message)
        self.row_number = row_number

    def format_message(self) -> str:
        if self.row_number is None:
            return str(self)
        return "Row " + str(self.row_number) + ": " + str(self)


def missing_column_message(missing_list: list[str]) -> str:
    return "Missing required columns: " + ", ".join(missing_list)


def invalid_row_message(row_number: int, column: str) -> CsvImportError:
    return CsvImportError("Invalid value for " + column, row_number)


class CsvRowError(CsvImportError):
    def __init__(self, row_number: int, column: str, value: str) -> None:
        super().__init__("Invalid value " + repr(value) + " for " + column, row_number)
        self.column = column
        self.value = value


def row_error_list(errors: list[CsvImportError]) -> list[str]:
    return [error.format_message() for error in errors]


def error_row_numbers(errors: list[CsvImportError]) -> list[int]:
    row_list: list[int] = []
    for error in errors:
        if error.row_number is not None:
            row_list.append(error.row_number)
    return row_list`),
        },
    ],
    grepList: [
        { pattern: "import_expense_csv" },
        { pattern: "parse_expense_row" },
        { pattern: "validate_header" },
        { pattern: "CsvImportError" },
        { pattern: "MAX_IMPORT_BYTES" },
        { pattern: "REQUIRED_COLUMN_LIST" },
        { pattern: "DATE_FORMAT" },
        { pattern: "ExpenseRepository" },
        { pattern: "add_expense" },
        { pattern: "Expense" },
        { pattern: "import_transaction_csv" },
        { pattern: "csv_text" },
        { pattern: "expense_list" },
        { pattern: "total_amount" },
        { pattern: "build_expense_csv_row" },
    ],
    unitList: [
        {
            name: "CSV row parsing",
            description:
                "Groups the CSV parser and its tests because both define header validation and row conversion.",
            files: ["expense_tracker/import/csv_importer.py", "expense_tracker/import/test_csv_importer.py"],
            related: [
                {
                    path: "expense_tracker/expense/model.py",
                    reason: "Parsed rows become Expense records with these fields.",
                },
                {
                    path: "expense_tracker/import/import_error.py",
                    reason: "Header and row errors use the shared CsvImportError type.",
                },
                {
                    path: "expense_tracker/import/csv_format.py",
                    reason: "Required columns and the date format come from the CSV format module.",
                },
            ],
            summary:
                "The parser validates CSV headers, converts date and amount strings into typed fields, rejects non positive amounts or empty categories, and imports accepted rows into the repository. Tests cover a valid file, row parsing, and missing columns.",
            findingList: [
                {
                    path: "expense_tracker/import/csv_importer.py",
                    anchor: "except (InvalidOperation, ValueError):",
                    severity: "problem",
                    title: "Report malformed CSV rows instead of skipping them",
                    verification:
                        "Traced every row through import_expense_csv. Amount parsing and validation errors are caught and ignored with continue, while the route only reports a final imported count.",
                    problem:
                        "Malformed rows raise InvalidOperation or ValueError, but the parser catches both and silently continues. Users see a lower import count without knowing which rows failed or why.",
                    impact: "Transactions disappear from an upload with no error, so totals and reports quietly diverge from the source CSV.",
                    fix: "Collect row failures with row numbers and either fail the import or return a detailed error list for partial imports.",
                },
            ],
            ruledOut:
                "Checked whether header errors are swallowed. validate_header runs before the row loop and raises CsvImportError to the route.",
        },
        {
            name: "CSV upload route",
            description:
                "Groups the upload route because it reads the multipart file, decodes it, and passes text to the importer.",
            files: ["expense_tracker/import/import_route.py"],
            related: [
                {
                    path: "expense_tracker/import/import_limits.py",
                    reason: "Upload route imports the maximum size constant for CSV files.",
                },
                {
                    path: "expense_tracker/import/csv_importer.py",
                    reason: "Route calls the CSV importer and catches its header error.",
                },
                {
                    path: "expense_tracker/expense/repository.py",
                    reason: "Route creates the repository that stores imported expenses.",
                },
            ],
            summary:
                "The route reads the uploaded file from the multipart form, decodes it as UTF-8 text, imports rows through the CSV parser, and returns imported and total amount values. It catches header errors and returns an error field.",
            findingList: [
                {
                    path: "expense_tracker/import/import_route.py",
                    anchor: 'upload = form["file"]',
                    severity: "problem",
                    title: "Enforce the CSV upload size limit",
                    verification:
                        "Reviewed the route with import_limits.py. The route imports MAX_IMPORT_BYTES but reads the whole upload into memory without checking its byte length or content type.",
                    problem:
                        "The route reads an uploaded file completely before any size check. The configured MAX_IMPORT_BYTES constant is never used, so a very large upload can consume server memory.",
                    impact: "A single large or repeated upload can exhaust memory and disrupt the service for other users.",
                    fix: "Check the upload size and content type before reading, and reject files larger than MAX_IMPORT_BYTES with a 413 response.",
                },
                {
                    path: "expense_tracker/import/import_route.py",
                    anchor: 'csv_text = (await upload.read()).decode("utf-8")',
                    severity: "suggestion",
                    title: "Decode uploads with utf-8-sig for spreadsheet exports",
                    verification:
                        "Checked the parser against the decode step. Spreadsheet CSV exports often include a byte order mark, which keeps the first header key from matching the date column after plain UTF-8 decoding.",
                    problem:
                        "The route decodes files with plain UTF-8. Files exported with a byte order mark leave the first header column with a hidden prefix and fail header validation.",
                    impact: "Users with common spreadsheet exports hit a confusing missing column error on otherwise valid files.",
                    fix: "Decode the upload bytes with utf-8-sig so an optional byte order mark is stripped automatically.",
                },
            ],
            ruledOut:
                "Checked whether unknown content types are accepted by accident. The helper rejects missing or unrelated content types.",
        },
        {
            name: "Expense repository storage",
            description: "Groups the repository because it owns storing imported expenses and calculating totals.",
            files: ["expense_tracker/expense/repository.py"],
            related: [
                {
                    path: "expense_tracker/expense/model.py",
                    reason: "Repository stores Expense records and reads their amount and category fields.",
                },
                {
                    path: "expense_tracker/import/import_route.py",
                    reason: "Route creates the repository and asks for its total amount after import.",
                },
            ],
            summary:
                "The repository keeps an in memory list of expense records, appends imported rows, returns copies for listing, filters by category, totals amounts, and clears stored entries.",
            findingList: [
                {
                    path: "expense_tracker/expense/repository.py",
                    anchor: "self.expense_list.append(expense)",
                    severity: "suggestion",
                    title: "Consider a batch insert for CSV imports",
                    verification:
                        "Reviewed the import loop and repository write path. Each accepted row calls add_expense and appends separately, so a failure after several rows leaves a partial list and no batch evidence.",
                    problem:
                        "add_expense stores one record per call. A large CSV import performs many small writes with no batch boundary to roll back or report.",
                    impact: "A batch operation would make partial import failures easier to handle and reduce storage overhead for large files.",
                    fix: "Add an add_expense_list method or run the import inside one database transaction.",
                },
            ],
            ruledOut:
                "Checked whether list_expense leaks the internal mutable list. It returns a shallow copy of the stored list.",
        },
    ],
    planSummary:
        "The pull request adds CSV transaction import for the expense tracker. It introduces a CSV parser with tests, an upload route that decodes files and calls the importer, and a repository that stores imported expense records.",
    reviewComment: [
        "Hi Tariq, thanks for adding CSV transaction import and tests for row parsing.",
        "",
        "## Overview",
        "",
        "This change adds a CSV parser with header validation and row conversion, an upload route that decodes files and calls the parser, and a repository for storing imported expenses. Tests cover valid files, row parsing, and missing columns.",
        "",
        "## Main Issues",
        "",
        "⚫️ [PROBLEM] Report malformed CSV rows instead of skipping them",
        "",
        "`import_expense_csv` catches parse and validation errors and silently continues. Users receive a lower import count with no list of failed rows. Collect row errors with line numbers and return them or fail the import.",
        "",
        "`expense_tracker/import/csv_importer.py`.",
        "",
        "⚫️ [PROBLEM] Enforce the CSV upload size limit",
        "",
        "The route imports `MAX_IMPORT_BYTES` but reads the full upload without checking its size. Reject files above the limit before reading them into memory.",
        "",
        "`expense_tracker/import/import_route.py`.",
        "",
        "## Additional Notes",
        "",
        "`expense_tracker/import/import_route.py`, decode with `utf-8-sig` so spreadsheet exports with a byte order mark do not break header validation.",
        "`expense_tracker/expense/repository.py`, consider a batch insert for larger CSV imports.",
        "",
        "This pull request should not be approved until malformed row reporting and upload limits are handled.",
    ].join("\n"),
    thread: {
        path: "expense_tracker/import/csv_importer.py",
        anchor: "except (InvalidOperation, ValueError):",
        author: "Tariq Walsh",
        question: "Should malformed rows fail the whole import or be reported with row numbers?",
        reply: "Fail the import by default and report the row numbers. The importer currently skips these rows with `continue`, so the user only sees a lower count. Partial import is safer as an explicit option that also returns the row errors.",
    },
    issue: {
        title: "Imported transaction CSV silently drops rows with bad amounts",
        description:
            "Uploading a CSV with one malformed amount imports the other rows and reports no error for the skipped row. The response should tell the user which rows failed.",
        author: "Jules Bennett",
        label: "bug",
        openComment:
            "Thanks for the report. `import_expense_csv` in `expense_tracker/import/csv_importer.py` skips rows with invalid values and does not record them, so the route only returns a count. Collecting the row errors and returning them from `import_transaction_csv` would show which rows failed.",
        question: "Can we include the row number in the import error response?",
        reply: "Yes. `CsvImportError` already has a `row_number` field, and `row_error_list` formats errors with it. The importer needs to record the number for each failed row, and the route can return that list with the imported count.",
        relatedList: [
            { number: 30, title: "Add manual expense entry form", state: "merged" },
            { number: 34, title: "Show import summary after upload", state: "opened" },
            { number: 37, title: "Reject zero amount expenses", state: "closed" },
        ],
    },
};

/**
 * Each repository contributes two scenarios in even IID then odd IID order.
 * The activity targetIid is the PR number for pr_* rows and the issue number for issue_* rows.
 */
export const scenarioList: Scenario[] = [
    webAppInvoiceExportScenario,
    webAppNotificationScenario,
    webAuthRefreshRotationScenario,
    webAuthPasswordResetScenario,
    expenseBudgetAlertScenario,
    expenseCsvImportScenario,
];
