import tokenCss from "@proval/asset/token.css?raw";

// The model learns these class names from apps/api/src/agent/pull-request/review/artifact.prompt.ts. Keep both in sync.
const ARTIFACT_CSS = `
:root { --line: color-mix(in srgb, var(--foreground) 15%, transparent); --surface: color-mix(in srgb, var(--foreground) 5%, transparent); color-scheme: light; }
.dark { color-scheme: dark; }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 60rem; padding: 1.5rem; background: var(--background); color: var(--foreground); font: 15px/1.6 ui-sans-serif, system-ui, sans-serif; overflow-wrap: break-word; }
h1 { font-size: 1.6rem; line-height: 1.3; margin: 0 0 0.75rem; }
h2 { font-size: 1.2rem; margin: 2rem 0 0.5rem; }
h3 { font-size: 1rem; margin: 1.25rem 0 0.25rem; }
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.875em; }
code { background: var(--surface); border-radius: 4px; padding: 0.1em 0.3em; }
pre { background: var(--surface); border-radius: var(--radius); padding: 0.75rem; overflow-x: auto; }
pre code { background: none; padding: 0; }
table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
th, td { border: 1px solid var(--line); padding: 0.4rem 0.6rem; text-align: left; vertical-align: top; }
th { background: var(--surface); }
details { border: 1px solid var(--line); border-radius: var(--radius); margin: 0.75rem 0; padding: 0.6rem 0.8rem; }
summary { cursor: pointer; font-weight: 600; }
svg { max-width: 100%; height: auto; }
.box { border: 1px solid var(--line); border-radius: var(--radius); padding: 0.75rem; }
.box > :first-child { margin-top: 0; }
.box > :last-child { margin-bottom: 0; }
.accent { background: var(--primary-muted); border-color: var(--primary); }
.add { background: var(--diff-add); border-color: var(--diff-add-foreground); }
.remove { background: var(--diff-remove); border-color: var(--diff-remove-foreground); }
.muted { color: var(--muted-foreground); }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.75rem; margin: 1rem 0; }
.flow { display: flex; flex-wrap: wrap; gap: 0.75rem 2rem; margin: 1rem 0; }
.flow > * { flex: 1 1 8rem; position: relative; }
.flow > :not(:last-child)::after { content: "→"; position: absolute; left: 100%; top: 50%; width: 2rem; transform: translateY(-50%); text-align: center; color: var(--muted-foreground); }
`;

export function buildArtifactDocument(body: string, isDark: boolean): string {
    return `<!doctype html>
<html class="${isDark ? "dark" : ""}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>${tokenCss}${ARTIFACT_CSS}</style>
</head>
<body>${body}</body>
</html>`;
}
