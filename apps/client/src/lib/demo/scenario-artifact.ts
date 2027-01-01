// Fictional content only. Never paste logs, code or names from a real instance.

export const webAppInvoiceExportArtifact = {
    product: String.raw`<header>
<h1>Download invoices as CSV</h1>
<p>Workspace members can export invoice history as a CSV file, filtered by status and issue dates. The download is built on the server and saved by the browser.</p>
</header>
<section>
<h2>What the export adds</h2>
<table>
<thead><tr><th>Item</th><th>Before</th><th>After</th></tr></thead>
<tbody>
<tr><td>Export action</td><td>None</td><td>CSV download for the selected workspace</td></tr>
<tr><td>File contents</td><td>None</td><td>A header row and one row per matching invoice</td></tr>
<tr><td>Filters</td><td>None</td><td>Status and from/to issue dates</td></tr>
<tr><td>Audit record</td><td>None</td><td>An audit event with row count and selected status</td></tr>
<tr><td>Download name</td><td>None</td><td>invoices-YYYY-MM-DD.csv from the browser date</td></tr>
</tbody>
</table>
</section>
<section>
<h2>How the CSV is written</h2>
<ul class="points">
<li><strong>Eight columns in order</strong> Each row lists Invoice number, Customer, Issued on, Due on, Status, Subtotal, Tax, and Total.</li>
<li><strong>Readable dates and amounts</strong> Dates use YYYY-MM-DD and amounts use two decimal places, converted from cents.</li>
<li><strong>Quoted cells</strong> A cell with a comma, quote, or line break is wrapped in quotes, and inner quotes are doubled.</li>
</ul>
</section>
<section>
<h2>When the export applies</h2>
<table>
<thead><tr><th>Condition</th><th>Behavior</th></tr></thead>
<tbody>
<tr><td>Session</td><td>The request needs a valid session cookie; otherwise it stops with a session error.</td></tr>
<tr><td>Workspace</td><td>If no workspace is selected, the request returns 403 with Workspace not selected.</td></tr>
<tr><td>Status filter</td><td>draft, open, paid, or void matches that status; any other value is ignored.</td></tr>
<tr><td>Date filters</td><td>from and to are compared to invoice issue time at midnight UTC, keeping issue times on or after from and on or before to.</td></tr>
<tr><td>Response</td><td>The body is sent as text/csv; charset=utf-8, attachment filename invoices.csv, with Cache-Control: no-store.</td></tr>
</tbody>
</table>
</section>`,
    code: String.raw`<header>
<h1>Invoice filters become a CSV download</h1>
<p>The route authenticates the caller, filters repository rows in pages, writes an escaped CSV, records an audit event, and returns the file for browser download.</p>
<figure>
<div class="diagram"><svg viewBox="0 0 880 360" role="img" aria-label="Invoice export flow from the route through the repository and CSV builder to the response and download helper">
<path class="edge" d="M240 40H320"/>
<path class="edge" d="M560 40H640"/>
<path class="edge" d="M760 80V104H440V140"/>
<path class="edge" d="M120 80V140"/>
<path class="edge" d="M560 180H640"/>
<path class="edge" d="M760 220V250H120V280"/>
<g class="new" transform="translate(0 0)"><rect class="node" width="240" height="80"/><text class="label" x="120" y="29">handleInvoiceExport</text><text class="note" x="120" y="54">checks session and filter</text></g>
<g transform="translate(320 0)"><rect class="node" width="240" height="80"/><text class="label" x="120" y="29">InvoiceService</text><text class="note" x="120" y="54">forwards workspace filter</text></g>
<g class="new" transform="translate(640 0)"><rect class="node" width="240" height="80"/><text class="label" x="120" y="29">InvoiceRepository</text><text class="note" x="120" y="54">adds paged listForExport</text></g>
<g transform="translate(0 140)"><rect class="node" width="240" height="80"/><text class="label" x="120" y="29">recordAuditEvent</text><text class="note" x="120" y="54">stores export audit event</text></g>
<g class="new" transform="translate(320 140)"><rect class="node" width="240" height="80"/><text class="label" x="120" y="29">buildInvoiceCsv</text><text class="note" x="120" y="54">escapes fields and joins</text></g>
<g transform="translate(640 140)"><rect class="node" width="240" height="80"/><text class="label" x="120" y="29">Response</text><text class="note" x="120" y="54">CSV body and headers</text></g>
<g class="new" transform="translate(0 280)"><rect class="node" width="240" height="80"/><text class="label" x="120" y="29">downloadInvoiceCsv</text><text class="note" x="120" y="54">saves dated CSV file</text></g>
</svg></div>
<figcaption>An export request moves through session checks, paged row filtering, CSV writing, an audit event, and returns a downloadable file.</figcaption>
</figure>
</header>
<section class="night">
<h2>The export happens in this order</h2>
<p>An HTTP request to the export route starts the path with a session cookie and query parameters.</p>
<ol class="steps">
<li><strong>Check access</strong> handleInvoiceExport reads the session, rejects a missing workspace, and builds the filter from the query string.</li>
<li><strong>Collect rows</strong> InvoiceService.listForExport calls InvoiceRepository.listForExport, which reads batches of 200 rows and keeps rows matching the dates and status.</li>
<li><strong>Write the CSV</strong> buildInvoiceCsv puts the header row first, maps each invoice to its fields, escapes each cell, and joins the lines with newlines.</li>
<li><strong>Record the event</strong> recordAuditEvent stores the workspace, user, invoice.export action, row count, and selected status.</li>
<li><strong>Return and save</strong> Response sends the CSV with download headers, and downloadInvoiceCsv creates a dated file and clicks a temporary link.</li>
</ol>
</section>
<section>
<h2>Key contracts in the new path</h2>
<table>
<thead><tr><th>Item</th><th>Before</th><th>After</th></tr></thead>
<tbody>
<tr><td>CSV builder</td><td>None</td><td>buildInvoiceCsv writes a header and escaped rows</td></tr>
<tr><td>Export response</td><td>None</td><td>text/csv; charset=utf-8 with attachment invoices.csv and Cache-Control: no-store</td></tr>
<tr><td>Repository query</td><td>Single invoice lookup only</td><td>listForExport reads pages of 200 and filters by issue date and status</td></tr>
<tr><td>Browser download</td><td>None</td><td>downloadInvoiceCsv saves a dated file through an anchor click</td></tr>
</tbody>
</table>
</section>
<section>
<h2>1. handleInvoiceExport checks access and builds the filter</h2>
<p>An export request enters handleInvoiceExport with a Request; it reads the session through requireSession and builds the filter from the URL.</p>
<pre><code>export async function handleInvoiceExport(request: Request): Promise&lt;Response> {
    const session = await requireSession(request);
    if (!session.workspaceId) {
        return new Response("Workspace not selected", { status: 403 });
    }
    const filter = buildFilter(new URL(request.url));</code></pre>
<p>A missing workspace stops with 403; otherwise buildFilter reads from, to, and status query parameters and passes the filter onward.</p>
</section>
<section>
<h2>2. InvoiceRepository.listForExport pages rows and applies the filter</h2>
<p>The service passes the workspace id and filter to listForExport. The repository reads batches of 200 rows from the database and runs matchesFilter on each row.</p>
<pre><code>function matchesFilter(row: InvoiceRow, filter: InvoiceFilter): boolean {
    if (filter.fromDate &amp;&amp; row.issuedAt.getTime() &lt; filter.fromDate.getTime()) {
        return false;
    }
    if (filter.toDate &amp;&amp; row.issuedAt.getTime() > filter.toDate.getTime()) {
        return false;
    }
    if (filter.status &amp;&amp; row.status !== filter.status) {
        return false;
    }
    return true;
}</code></pre>
<p>Each kept row is converted with toInvoice and appended; the loop stops when a batch returns fewer than EXPORT_BATCH_SIZE rows and returns the list.</p>
</section>
<section>
<h2>3. buildInvoiceCsv escapes fields and joins the header with rows</h2>
<p>The matching invoice list enters buildInvoiceCsv, which maps each invoice with buildInvoiceCsvRow and puts CSV_HEADER_LIST first.</p>
<pre><code>function escapeCsvField(value: string): string {
    if (!/[",\n\r]/.test(value)) {
        return value;
    }
    return '"' + value.replaceAll('"', '""') + '"';
}
...
export function buildInvoiceCsv(invoiceList: Invoice[]): string {
    const lineList = [CSV_HEADER_LIST, ...invoiceList.map(buildInvoiceCsvRow)];
    return lineList
        .map((fieldList) => fieldList.map((field) => escapeCsvField(field)).join(","))
        .join("\n");
}</code></pre>
<p>The joined string leaves for the route, which records the audit event next.</p>
</section>
<section>
<h2>4. recordAuditEvent stores the export metadata</h2>
<p>After the CSV string is ready, handleInvoiceExport calls recordAuditEvent with the session workspace and user, action invoice.export, and metadata.</p>
<pre><code>    await recordAuditEvent({
        workspaceId: session.workspaceId,
        userId: session.userId,
        action: "invoice.export",
        metadata: {
            rowCount: invoiceList.length,
            status: filter.status ?? "all",
        },
    });</code></pre>
<p>The metadata carries invoiceList.length as rowCount and filter.status or all as status; the route then builds the response.</p>
</section>
<section>
<h2>5. downloadInvoiceCsv saves the CSV with a dated name</h2>
<p>The route returns the CSV with status 200 and download headers; the browser helper receives the CSV text and a file name from buildInvoiceExportFileName.</p>
<pre><code>export function downloadInvoiceCsv(csv: string, fileName: string): void {
    const blob = createInvoiceCsvBlob(csv);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}</code></pre>
<p>downloadInvoiceCsv creates a text/csv;charset=utf-8 Blob, opens an object URL, appends a temporary anchor with the file name, clicks it, removes the link, and revokes the URL.</p>
</section>
<section>
<h2>Where to start</h2>
<details open>
<summary>Export route and repository</summary>
<ul>
<li><code>src/billing/export/export-invoice.route.ts</code> adds handleInvoiceExport, query parsing, and the CSV response.</li>
<li><code>src/billing/invoice/invoice.repository.ts</code> adds listForExport, matchesFilter, the batch size, and openInvoiceRepository.</li>
</ul>
</details>
<details>
<summary>CSV writer and browser download</summary>
<ul>
<li><code>src/billing/export/invoice-csv.ts</code> adds the header list, field escaping, and buildInvoiceCsv.</li>
<li><code>src/billing/export/download.ts</code> adds file naming, blob creation, download click, and support check.</li>
</ul>
</details>
<details>
<summary>Tests</summary>
<ul>
<li><code>src/billing/export/invoice-csv.test.ts</code> covers the header columns, a full row, quoting for commas and quotes, and calendar date formatting.</li>
</ul>
</details>
</section>`,
    change: String.raw`<header>
<h1>Changes</h1>
<p>This pull request adds a filtered invoice CSV export for workspace members, with an audit record and a browser download.</p>
</header>
<section>
<details>
<summary>Files 5</summary>
<ul>
<li><code>src/billing/export/invoice-csv.ts</code>: existing → modified</li>
<li><code>src/billing/export/export-invoice.route.ts</code>: none → added</li>
<li><code>src/billing/export/download.ts</code>: none → added</li>
<li><code>src/billing/export/invoice-csv.test.ts</code>: none → added</li>
<li><code>src/billing/invoice/invoice.repository.ts</code>: existing → modified</li>
</ul>
</details>
<details>
<summary>Constants 4</summary>
<ul>
<li><code>CSV_HEADER_LIST</code>: none → eight CSV column labels</li>
<li><code>INVOICE_STATUS_LIST</code>: none → draft, open, paid, void</li>
<li><code>EXPORT_BATCH_SIZE</code>: none → 200</li>
<li><code>CSV_MIME_TYPE</code>: none → text/csv;charset=utf-8</li>
</ul>
</details>
<details>
<summary>Export functions 8</summary>
<ul>
<li><code>escapeCsvField</code>: none → quotes cells with commas, quotes, or line breaks</li>
<li><code>buildInvoiceCsv</code>: none → joins the header and escaped invoice rows</li>
<li><code>parseStatus</code>: none → returns a valid InvoiceStatus or undefined</li>
<li><code>buildFilter</code>: none → reads from, to, and status query parameters</li>
<li><code>handleInvoiceExport</code>: none → authenticates, loads rows, records audit, returns CSV</li>
<li><code>matchesFilter</code>: none → checks issue date bounds and status</li>
<li><code>InvoiceRepository.listForExport</code>: none → pages rows by 200 and filters them</li>
<li><code>openInvoiceRepository</code>: none → creates a repository with the shared database</li>
</ul>
</details>
<details>
<summary>Download helpers 5</summary>
<ul>
<li><code>padTwo</code>: none → pads a number to two digits</li>
<li><code>buildInvoiceExportFileName</code>: none → invoices-YYYY-MM-DD.csv from a date</li>
<li><code>createInvoiceCsvBlob</code>: none → Blob with the CSV media type</li>
<li><code>downloadInvoiceCsv</code>: none → blob URL, temporary link click, cleanup</li>
<li><code>isInvoiceCsvExportSupported</code>: none → checks URL.createObjectURL availability</li>
</ul>
</details>
<details>
<summary>Tests 5</summary>
<ul>
<li><code>createInvoice</code>: none → test fixture with override support</li>
<li><code>formats the header columns</code>: none → test in invoice-csv.test.ts</li>
<li><code>formats a single invoice row</code>: none → test in invoice-csv.test.ts</li>
<li><code>quotes fields with commas and quotes</code>: none → test in invoice-csv.test.ts</li>
<li><code>formats dates as calendar days</code>: none → test in invoice-csv.test.ts</li>
</ul>
</details>
</section>`,
};

export const webAppNotificationArtifact = {
    product: String.raw`<header>
<h1>One shared unread notification count</h1>
<p>Notification widgets now read one shared count instead of keeping local bell state. Read actions and incoming socket events update that count and the bell together.</p>
</header>
<section>
<h2>What is different for the bell</h2>
<table>
<thead><tr><th>Item</th><th>Before</th><th>After</th></tr></thead>
<tbody>
<tr><td>Count source</td><td>Local bell state</td><td>Shared unread count store</td></tr>
<tr><td>Read a notification</td><td>No shared decrement</td><td>Server request succeeds, then count decreases by 1</td></tr>
<tr><td>Mark all read</td><td>No shared reset</td><td>Count resets to 0, then restores the previous value if the request throws</td></tr>
<tr><td>New notification event</td><td>No shared refresh</td><td>Server count is fetched and published</td></tr>
<tr><td>Read event</td><td>No shared decrement</td><td>Shared count decreases by 1</td></tr>
</tbody>
</table>
</section>
<section>
<h2>What the bell shows</h2>
<ul class="points">
<li><strong>Badge text</strong> Shows the count normally and 99+ when the count is above 99. A count of 0 marks the badge empty.</li>
<li><strong>Readable label</strong> The label is No unread notifications at 0, 1 unread notification at 1, and N unread notifications otherwise.</li>
<li><strong>Visibility</strong> The bell is visible only when the count is above 0 and the stored bell preference is enabled; it is on by default.</li>
</ul>
</section>
<section>
<h2>When the count changes</h2>
<table>
<thead><tr><th>Condition</th><th>Behavior</th></tr></thead>
<tbody>
<tr><td>Count bounds</td><td>Updates truncate fractions and never go below 0.</td></tr>
<tr><td>New subscriber</td><td>The listener is added and called once with 0 immediately.</td></tr>
<tr><td>Mark all failure</td><td>If the request throws, the count returns to its value before the reset and the error is rethrown.</td></tr>
<tr><td>Invalid socket message</td><td>Malformed JSON and non-notification payloads are ignored; read events need a string notification id.</td></tr>
<tr><td>Socket close</td><td>The gateway opens a new socket after 1000 ms.</td></tr>
</tbody>
</table>
</section>`,
    code: String.raw`<header>
<h1>Unread count flows from events to bell</h1>
<p>The shared store owns the count and listeners, the API client owns requests, the socket gateway routes events into the store and sync helper, and the bell renders every published count.</p>
<figure>
<div class="diagram"><svg viewBox="0 0 880 360" role="img" aria-label="Notification event and read action flow from the gateway and API client into the shared store and bell">
<path class="edge" d="M400 40H480"/>
<path class="edge" d="M800 80V140"/>
<path class="edge" d="M560 80V100H300V140"/>
<path class="edge" d="M120 80V140"/>
<path class="edge" d="M400 180H480"/>
<path class="edge" d="M200 220V280"/>
<g class="new" transform="translate(0 0)"><rect class="node" width="400" height="80"/><text class="label" x="200" y="29">connectNotificationGateway</text><text class="note" x="200" y="54">routes created and read events</text></g>
<g transform="translate(480 0)"><rect class="node" width="400" height="80"/><text class="label" x="200" y="29">syncUnreadCount</text><text class="note" x="200" y="54">fetches count and sets the store</text></g>
<g class="new" transform="translate(0 140)"><rect class="node" width="400" height="80"/><text class="label" x="200" y="29">unread-store.ts</text><text class="note" x="200" y="54">holds count and publishes changes</text></g>
<g class="new" transform="translate(480 140)"><rect class="node" width="400" height="80"/><text class="label" x="200" y="29">notification-api.ts</text><text class="note" x="200" y="54">fetches, marks read, marks all read</text></g>
<g class="new" transform="translate(0 280)"><rect class="node" width="400" height="80"/><text class="label" x="200" y="29">createNotificationBell</text><text class="note" x="200" y="54">renders badge, label, visibility</text></g>
</svg></div>
<figcaption>Socket and read events change one shared count, and the bell renders every published value.</figcaption>
</figure>
</header>
<section class="night">
<h2>The unread update happens in this order</h2>
<p>A notification socket message or a user read action starts the path for the shared count.</p>
<ol class="steps">
<li><strong>Open the socket</strong> connectNotificationGateway opens a socket through openNotificationSocket and listens for messages.</li>
<li><strong>Check the event</strong> isNotificationEvent accepts notification.created and notification.read with a string notification id after JSON parsing.</li>
<li><strong>Refresh the count</strong> syncUnreadCount calls fetchUnreadCount, then setUnreadCount clamps and truncates the result and publishes it.</li>
<li><strong>Change the count</strong> decrementUnreadCount lowers the store count by one for a read event, while markNotificationRead calls the API then decrements and markAllNotificationRead resets to 0 and restores on throw.</li>
<li><strong>Render the bell</strong> createNotificationBell subscribes to the store and each count updates badge text, data-empty, aria-label, and hidden state from formatBellLabel.</li>
</ol>
</section>
<section>
<h2>Values and contracts the change adds</h2>
<table>
<thead><tr><th>Item</th><th>Before</th><th>After</th></tr></thead>
<tbody>
<tr><td>Store count</td><td>No shared store</td><td>Integer clamped to 0 or above and published to listeners</td></tr>
<tr><td>Bell label</td><td>No formatter</td><td>No unread notifications / 1 unread notification / N unread notifications</td></tr>
<tr><td>Badge text</td><td>No bell renderer</td><td>Count capped at 99+, with data-empty and aria-label attributes</td></tr>
<tr><td>New subscriber</td><td>No subscription</td><td>Added to the listener list and called with 0 immediately</td></tr>
<tr><td>Socket reconnect</td><td>No gateway</td><td>Reconnect after 1000 ms on socket close</td></tr>
</tbody>
</table>
</section>
<section>
<h2>1. connectNotificationGateway parses socket events and routes them</h2>
<p>Each socket message enters the listener from connectNotificationGateway; malformed JSON returns early before payload validation.</p>
<pre><code>export function connectNotificationGateway(socketUrl: string): () => void {
    const socket = openNotificationSocket(socketUrl);
    socket.addEventListener("message", (messageEvent) => {
        let payload: unknown;
...
        if (!isNotificationEvent(payload)) return;
        if (payload.type === "notification.created") {
            void syncUnreadCount();
            return;
        }
        decrementUnreadCount();
...</code></pre>
<p>An accepted created event calls syncUnreadCount without waiting, and any other accepted event calls decrementUnreadCount; the close listener schedules connectNotificationGateway again after RECONNECT_DELAY_MS of 1000 ms, and cleanup closes an open or connecting socket.</p>
</section>
<section>
<h2>2. isNotificationEvent accepts created and read events</h2>
<p>The parsed payload from connectNotificationGateway reaches this guard.</p>
<pre><code>function isNotificationEvent(value: unknown): value is NotificationEvent {
    if (!value || typeof value !== "object") return false;
    const event = value as { type?: unknown; notificationId?: unknown };
    if (event.type === "notification.created") return true;
    return event.type === "notification.read" &amp;&amp; typeof event.notificationId === "string";
}</code></pre>
<p>A non-object is rejected; created passes on its type alone, and read passes only with a string notificationId. Accepted events leave as NotificationEvent values and others are ignored.</p>
</section>
<section>
<h2>3. setUnreadCount clamps the count and notifies listeners</h2>
<p>syncUnreadCount passes the fetched count into setUnreadCount; increment and decrement route their new totals through the same function.</p>
<pre><code>export function setUnreadCount(nextCount: number): void {
    unreadCount = Math.max(0, Math.trunc(nextCount));
    publishUnreadCount();
}
...
function publishUnreadCount(): void {
    for (const listener of listenerList) {
        listener(unreadCount);
    }
}</code></pre>
<p>The stored value is clamped to at least 0 and truncated to an integer before publishUnreadCount calls each registered listener with the new count.</p>
</section>
<section>
<h2>4. markNotificationRead and markAllNotificationRead adjust the count</h2>
<p>A single read action enters markNotificationRead with a notification id, and mark all enters markAllNotificationRead without arguments; both call request functions from notification-api.ts.</p>
<pre><code>export async function markNotificationRead(notificationId: string): Promise&lt;void> {
    await markNotificationReadRequest(notificationId);
    decrementUnreadCount();
}

export async function markAllNotificationRead(): Promise&lt;void> {
    const previousCount = unreadCount;
    setUnreadCount(0);
    try {
        await markAllNotificationReadRequest();
    } catch (error) {
        setUnreadCount(previousCount);
        throw error;
    }
}</code></pre>
<p>markNotificationRead awaits the request and then calls decrementUnreadCount. markAllNotificationRead saves the current count, sets 0, awaits the request, and restores the saved count before rethrowing when the request throws.</p>
</section>
<section>
<h2>5. createNotificationBell renders count, label, and visibility</h2>
<p>createNotificationBell receives the bell element, renders getUnreadCount() once, then subscribes render to the store and returns the unsubscribe callback; the subscription calls render with 0 immediately.</p>
<pre><code>export function createNotificationBell(element: HTMLElement): () => void {
    const render = (count: number): void => {
        const state = toBellViewState(count);
        element.textContent = state.count > 99 ? "99+" : String(state.count);
        element.setAttribute("data-empty", state.count === 0 ? "true" : "false");
        element.setAttribute("aria-label", state.label);
        element.hidden = !state.visible;
    };
    render(getUnreadCount());
    return subscribeUnreadCount(render);
}</code></pre>
<p>Each render builds BellViewState with toBellViewState: label comes from formatBellLabel, visible is count above 0 and the stored bell preference; text caps at 99+, data-empty is true at 0, aria-label uses the label, and hidden is the inverse of visible.</p>
</section>
<section>
<h2>Where to start</h2>
<details open>
<summary>Store and bell</summary>
<ul>
<li><code>src/notifications/unread-store.ts</code> adds the count state, listeners, read actions, and count updates.</li>
<li><code>src/notifications/notification-bell.ts</code> adds the label formatter, view state, bell renderer, and visibility check.</li>
</ul>
</details>
<details>
<summary>API and socket path</summary>
<ul>
<li><code>src/notifications/notification-api.ts</code> adds unread count fetch, mark read, mark all read, and cache cleanup.</li>
<li><code>src/notifications/notification-gateway.ts</code> adds the event guard, socket listener, reconnect, and cleanup.</li>
</ul>
</details>
</section>`,
    change: String.raw`<header>
<h1>Changes</h1>
<p>This pull request moves the unread notification count into a shared store that feeds the bell from API and socket updates.</p>
</header>
<section>
<details>
<summary>Files 4</summary>
<ul>
<li><code>src/notifications/unread-store.ts</code>: none → added</li>
<li><code>src/notifications/notification-bell.ts</code>: none → added</li>
<li><code>src/notifications/notification-api.ts</code>: none → added</li>
<li><code>src/notifications/notification-gateway.ts</code>: none → added</li>
</ul>
</details>
<details>
<summary>Variables 3</summary>
<ul>
<li><code>unreadCount</code>: none → 0</li>
<li><code>listenerList</code>: none → empty listener array</li>
<li><code>RECONNECT_DELAY_MS</code>: none → 1000</li>
</ul>
</details>
<details>
<summary>Store functions 8</summary>
<ul>
<li><code>getUnreadCount</code>: none → returns the stored count</li>
<li><code>setUnreadCount</code>: none → clamps to a non-negative integer and publishes</li>
<li><code>incrementUnreadCount</code>: none → adds delta and calls setUnreadCount</li>
<li><code>decrementUnreadCount</code>: none → subtracts delta and calls setUnreadCount</li>
<li><code>subscribeUnreadCount</code>: none → adds listener, calls it with 0, returns unsubscribe</li>
<li><code>publishUnreadCount</code>: none → calls every listener with the count</li>
<li><code>markNotificationRead</code> in <code>src/notifications/unread-store.ts</code>: none → awaits the API mark then decrements</li>
<li><code>markAllNotificationRead</code> in <code>src/notifications/unread-store.ts</code>: none → resets to 0, awaits mark all, restores on throw</li>
</ul>
</details>
<details>
<summary>Bell functions 4</summary>
<ul>
<li><code>formatBellLabel</code>: none → label for 0, 1, or more unread notifications</li>
<li><code>toBellViewState</code>: none → count, label, and visibility from count and preference</li>
<li><code>createNotificationBell</code>: none → renders state and subscribes to store updates</li>
<li><code>isBellVisible</code>: none → returns the view state visibility flag</li>
</ul>
</details>
<details>
<summary>API functions 5</summary>
<ul>
<li><code>readJson</code>: none → throws on failed response and parses JSON</li>
<li><code>fetchUnreadCount</code>: none → requests unread count and returns body count</li>
<li><code>markNotificationRead</code> in <code>src/notifications/notification-api.ts</code>: none → posts encoded id then checks response</li>
<li><code>markAllNotificationRead</code> in <code>src/notifications/notification-api.ts</code>: none → posts read-all request</li>
<li><code>clearNotificationCache</code>: none → deletes notification-cache cache when available</li>
</ul>
</details>
<details>
<summary>Gateway functions 2</summary>
<ul>
<li><code>isNotificationEvent</code>: none → validates created and read payloads</li>
<li><code>connectNotificationGateway</code>: none → opens socket, routes events, reconnects, returns cleanup</li>
</ul>
</details>
</section>`,
};
