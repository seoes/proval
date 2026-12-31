// Fictional content only. Never paste logs, code or names from a real instance.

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
        reply: "Good catch. I will prefix those values with a single quote and add a regression test.",
    },
    issue: {
        title: "Invoice export misses the final day of a filtered range",
        description:
            "When a date range is selected in the invoice history page, the downloaded CSV stops one day early. The report should include invoices issued on the selected end date.",
        author: "Riley Chen",
        label: "bug",
        openComment:
            "Thanks for the report. I checked the invoice query path and the export filter builds the end date at midnight, so invoices issued later that day are dropped. I will open a fix that uses the end of the selected day.",
        question: "Can we add a regression test for an invoice issued late on the end date?",
        reply: "Yes. The new export test will include an invoice issued in the evening and assert that it appears in the CSV.",
        relatedList: [
            { number: 134, title: "Add status filter to the invoice history page", state: "merged" },
            { number: 136, title: "Record audit events for billing exports", state: "closed" },
            { number: 138, title: "Add dated file name to invoice downloads", state: "opened" },
        ],
    },
};

/** Same repository pairs use even IID at index 0 and odd IID at index 1. */
export const scenarioList: Scenario[] = [webAppInvoiceExportScenario];
