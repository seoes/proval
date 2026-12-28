import regularFont from "@proval/asset/font/WantedSansStd-Regular.woff2?inline";
import semiBoldFont from "@proval/asset/font/WantedSansStd-SemiBold.woff2?inline";
import tokenCss from "@proval/asset/token.css?raw";

// The model learns these class names from apps/api/src/agent/pull-request/review/artifact.prompt.ts. Keep both in sync.
const ARTIFACT_CSS = `
@font-face { font-family: "Wanted Sans Std"; font-weight: 400; src: url("${regularFont}") format("woff2"); }
@font-face { font-family: "Wanted Sans Std"; font-weight: 600 800; src: url("${semiBoldFont}") format("woff2"); }

* { box-sizing: border-box; }

:root {
  --page: color-mix(in srgb, var(--background), white 60%);
  --card: white;
  --cover: var(--primary-text);
  --night: color-mix(in srgb, var(--primary) 20%, black);
  --edge: var(--muted-foreground);
  color-scheme: light;
}
.dark {
  --page: var(--background);
  --card: color-mix(in srgb, var(--background), white 7%);
  --cover: color-mix(in srgb, var(--primary) 80%, black);
  --night: color-mix(in srgb, var(--primary) 14%, black);
  color-scheme: dark;
}
/* The night section swaps the base colors, so everything inside it follows without a rule of its own. */
.night {
  --foreground: white;
  --muted-foreground: color-mix(in srgb, white 68%, var(--night));
  --card: color-mix(in srgb, white 9%, var(--night));
  --page: var(--night);
}
:root, .night {
  --line: color-mix(in srgb, var(--foreground) 13%, transparent);
  --surface: color-mix(in srgb, var(--foreground) 6%, transparent);
}

/* The model writes the whole look of a screen inside a mock, so no rule below may reach into it. */
@scope (:root) to (.mock > *) {
body {
  margin: 0;
  padding-bottom: 4.5rem;
  background: var(--page);
  color: var(--foreground);
  font: 1rem/1.7 "Wanted Sans Std", ui-sans-serif, system-ui, sans-serif;
  overflow-wrap: break-word;
}
/* Bands run edge to edge, and their content shares one centered width. */
body > * { margin: 0; padding: 4.5rem max(2.5rem, calc((100% - 66rem) / 2)) 0; }
:is(header, section) > * { margin: 0; }
:is(header, section) > * + * { margin-top: 1.5rem; }

h1, h2, h3, summary, .statement { text-wrap: balance; }
h1 { font-size: clamp(2.25rem, 6.2vw, 4rem); font-weight: 700; letter-spacing: -0.04em; line-height: 1.12; max-width: 15em; }
h2 { font-size: clamp(1.5rem, 3.4vw, 2.125rem); font-weight: 700; letter-spacing: -0.03em; line-height: 1.25; max-width: 22em; }
h3 { font-size: 1rem; font-weight: 600; line-height: 1.5; }
section > p { max-width: 42rem; }
section > h2 + p { color: var(--muted-foreground); font-size: 1.125rem; margin-top: 0.75rem; }
section > .statement { color: var(--foreground); font-size: clamp(1.375rem, 3vw, 1.875rem); font-weight: 600; letter-spacing: -0.025em; line-height: 1.45; max-width: 30em; }
section > h2:has(+ .statement) { color: var(--primary-text); font-size: 1.125rem; letter-spacing: -0.01em; }
strong { font-weight: 600; }
.muted { color: var(--muted-foreground); }

/* The blue stops above the bottom of the cover, so the main picture hangs over its edge. */
header {
  background: radial-gradient(60rem 36rem at 88% -12%, color-mix(in srgb, white 34%, transparent), transparent 70%) no-repeat, linear-gradient(var(--cover), var(--cover)) no-repeat;
  background-size: 100% 100%;
  color: white;
  padding-bottom: 4.5rem;
  padding-top: 5rem;
}
header:has(figure) { background-size: 100% calc(100% - 8.5rem); padding-bottom: 0; }
header > p { color: color-mix(in srgb, white 88%, var(--cover)); font-size: clamp(1.0625rem, 2vw, 1.3125rem); line-height: 1.6; max-width: 38rem; text-wrap: balance; }
header > figure { margin-top: 3.25rem; }

code, pre { font-family: "Google Sans Code", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.86em; }
code { background: var(--surface); border-radius: 5px; padding: 0.12em 0.35em; }
pre { background: var(--card); border: 1px solid var(--line); border-radius: 1rem; line-height: 1.6; padding: 1.25rem 1.5rem; overflow-x: auto; }
pre code { background: none; padding: 0; }
ul, ol { padding-left: 1.25rem; }
li::marker { color: var(--muted-foreground); }

/* Tiles. An odd count gives the first tile the full width. */
.points { display: grid; gap: 1rem; grid-template-columns: repeat(2, minmax(0, 1fr)); list-style: none; padding: 0; }
.points > li { background: var(--card); border: 1px solid var(--line); border-radius: 1.5rem; color: var(--muted-foreground); display: flow-root; line-height: 1.6; padding: 1.75rem; }
.points > li > strong { color: var(--foreground); display: block; font-size: 1.375rem; letter-spacing: -0.02em; line-height: 1.35; margin-bottom: 0.5rem; }
.points > li:first-child { background: var(--primary-muted); border-color: transparent; }
.points > li > svg { display: block; height: 8.5rem; margin: 0 0 1.5rem; max-width: 100%; }
.points > li:first-child:nth-last-child(odd) { grid-column: 1 / -1; }
.points > li:first-child:nth-last-child(odd) > svg { float: right; margin: 0 0 0 2rem; max-width: 50%; }

.steps { counter-reset: step; display: grid; gap: 2.5rem 0; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); list-style: none; padding: 0; }
section > .steps { margin-top: 2.75rem; }
.steps > li { border-top: 2px solid var(--line); color: var(--muted-foreground); counter-increment: step; line-height: 1.6; padding: 1.75rem 2rem 0 0; position: relative; }
.steps > li::before { content: counter(step); color: var(--foreground); display: block; font-size: 2.75rem; font-weight: 700; letter-spacing: -0.04em; line-height: 1; margin-bottom: 1rem; }
.steps > li::after { content: ""; position: absolute; left: 0; top: -7px; width: 12px; height: 12px; border-radius: 50%; background: var(--primary); box-shadow: 0 0 0 5px var(--page); }
.steps > li > strong { color: var(--foreground); display: block; font-size: 1.125rem; margin-bottom: 0.25rem; }

.night { background: var(--night); color: var(--foreground); margin-top: 4.5rem; padding-bottom: 5rem; padding-top: 5rem; }

table { border-collapse: collapse; font-variant-numeric: tabular-nums; width: 100%; }
th, td { border-bottom: 1px solid var(--line); padding: 1.125rem 1.5rem 1.125rem 0; text-align: left; vertical-align: top; }
tr:last-child > td { border-bottom: 0; }
thead th { border-bottom: 2px solid var(--foreground); color: var(--muted-foreground); font-size: 0.875rem; font-weight: 400; padding-top: 0; }
td:first-child { font-weight: 600; }

details { border-top: 1px solid var(--line); }
details:last-child { border-bottom: 1px solid var(--line); }
section > details + details { margin-top: 0; }
summary { cursor: pointer; display: flex; font-weight: 600; justify-content: space-between; list-style: none; padding: 1.125rem 0; }
summary::-webkit-details-marker { display: none; }
summary::after { content: "+"; color: var(--muted-foreground); font-size: 1.5rem; font-weight: 400; line-height: 1.2; }
details[open] > summary::after { content: "−"; }
details > :not(summary) { font-size: 0.9375rem; margin: 0 0 1.25rem; }

figure > * { margin: 0; }
figcaption { color: var(--muted-foreground); font-size: 0.9375rem; line-height: 1.6; margin-top: 1.25rem; max-width: 42rem; }

.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr)); gap: 1.5rem; }
.grid > * { margin: 0; min-width: 0; }
.grid:has(.mock) { grid-auto-rows: 1fr; }
.grid > :has(> .mock) { display: flex; flex-direction: column; }
.grid > * > .mock { flex: 1; }
.grid > * > h3 { margin: 0 0 0.75rem; }
.box { background: var(--card); border: 1px solid var(--line); border-radius: 1rem; line-height: 1.6; padding: 1.25rem 1.5rem; }
.box > * { margin: 0 0 0.5rem; }
.box > :last-child { margin-bottom: 0; }
.box.add { background: var(--diff-add); border-color: var(--diff-add-foreground); }
.box.remove { background: var(--diff-remove); border-color: var(--diff-remove-foreground); }

/* A diagram is drawn on an 880 unit wide canvas. It scrolls on a narrow screen, because shrinking makes its text unreadable. */
.diagram { background: var(--card); border-radius: 1.5rem; overflow-x: auto; padding: clamp(1.25rem, 3.5vw, 2.5rem); }
header .diagram { box-shadow: 0 1px 2px rgb(0 0 0 / 0.08), 0 24px 48px -16px rgb(0 0 0 / 0.28); color: var(--foreground); }
.night .diagram { background: none; border-radius: 0; padding: 2px; }
figure > h3 + .diagram { margin-top: 0.75rem; }
figure > .diagram + h3 { margin-top: 1.75rem; }
.diagram > svg { display: block; height: auto; min-width: 38rem; overflow: visible; width: 100%; }
.zone { fill: var(--surface); rx: 20px; }
.node { fill: color-mix(in srgb, var(--foreground) 5%, var(--card)); rx: 14px; }
.new > .node { fill: var(--cover); }
.old > .node { fill: none; stroke: var(--muted-foreground); stroke-dasharray: 6 5; stroke-width: 1.5; }
.edge { fill: none; stroke: var(--edge); stroke-linejoin: round; stroke-width: 2; marker-end: url(#arrow); }
.edge.old { stroke-dasharray: 6 5; }
.edge.new { stroke: var(--primary); marker-end: url(#arrow-new); }
.label, .note { dominant-baseline: central; text-anchor: middle; }
.label { fill: var(--foreground); font-size: 16px; font-weight: 600; }
.note { fill: var(--muted-foreground); font-size: 13px; }
.new > :is(.label, .note) { fill: white; }
.old > .label { fill: var(--muted-foreground); }

/* Spot drawings inside a tile use these plain shapes. */
.ink { fill: var(--foreground); }
.soft { fill: color-mix(in srgb, var(--foreground) 14%, var(--card)); }
.paper { fill: var(--card); stroke: var(--line); }
.blue { fill: var(--primary); }
.line { fill: none; stroke: var(--foreground); stroke-linecap: round; stroke-linejoin: round; stroke-width: 3; }
.line.blue { stroke: var(--primary); }

.mock { display: grid; grid-template: auto 1fr / minmax(0, 1fr); border: 1px solid var(--line); border-radius: 1rem; background: white padding-box; box-shadow: 0 1px 2px rgb(0 0 0 / 0.08), 0 24px 48px -16px rgb(0 0 0 / 0.28); color: black; color-scheme: light; contain: paint; font-size: 0.875rem; line-height: 1.5; overflow-x: auto; }
.mock::before { content: "● ● ●"; display: block; position: sticky; left: 0; border-bottom: 1px solid rgb(0 0 0 / 0.08); background: rgb(0 0 0 / 0.03); color: rgb(0 0 0 / 0.2); font-size: 0.6875rem; letter-spacing: 0.05em; line-height: 2.25rem; padding: 0 1rem; }

@media (max-width: 46rem) {
  body > * { padding: 3rem 1.25rem 0; }
  header { padding-top: 3rem; }
  .night { margin-top: 3rem; padding-bottom: 3.5rem; padding-top: 3.5rem; }
  .points { grid-template-columns: minmax(0, 1fr); }
  .points > li:first-child:nth-last-child(odd) > svg { float: none; margin: 0 0 1.25rem; max-width: 100%; }
  .diagram { border-radius: 1rem; }
  .steps { grid-template-columns: minmax(0, 1fr); }
}
}
`;

// Every diagram shares these arrowheads through the edge class, so the model writes no marker and no id can collide.
const ARROW_SVG = `<svg aria-hidden="true" style="position:absolute;width:0;height:0"><defs>${[
    ["arrow", "--edge"],
    ["arrow-new", "--primary"],
]
    .map(
        ([id, color]) =>
            `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10z" style="fill:var(${color})"/></marker>`,
    )
    .join("")}</defs></svg>`;

export function buildArtifactDocument(body: string, isDark: boolean): string {
    // Korean breaks at spaces. Japanese and Chinese have none, so the rule cannot apply to every page.
    const wordBreakCss = /[가-힣]/.test(body) ? "body { word-break: keep-all; }" : "";
    return `<!doctype html>
<html class="${isDark ? "dark" : ""}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
<style>${tokenCss}${ARTIFACT_CSS}${wordBreakCss}</style>
</head>
<body>${body}${ARROW_SVG}</body>
</html>`;
}
