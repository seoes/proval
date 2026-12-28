import { posix } from "node:path";
import type { Workspace } from "../../../git-provider/workspace.js";
import { isGeneratedPath } from "../triage/rules.js";

export type LocalRelatedFile = {
    path: string;
    reason: string;
};

export type LocalContextDiscovery = {
    relatedList: LocalRelatedFile[];
    relatedBySourceMap: Map<string, LocalRelatedFile[]>;
    hygieneNoteList: string[];
};

const MAX_CHANGED_FILE_READ_COUNT = 10;
const MAX_CHANGED_FILE_CHAR_COUNT = 16000;
const MAX_RELATED_FILE_COUNT = 6;
const JS_TS_EXTENSION_LIST = [".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs", "/index.ts", "/index.tsx", "/index.js"];
const ENV_TRIGGER_PATH_PATTERN =
    /(?:^|\/)(?:\.env(?:\.[a-z0-9_-]+)?|Dockerfile|compose\.ya?ml|docker-compose\.ya?ml)$/i;
const ENV_TRIGGER_TEXT_PATTERN =
    /(?:\.env(?:\.example|\.sample|\.local)?|process\.env|os\.environ|\bgetenv\s*\(|\bqa_env\s*\(|\benv\s*\(|_TOKEN\b|_SECRET\b|_API_KEY\b|_PASSWORD\b)/i;
const TRACKED_ENV_FILE_PATTERN = /^\.env(?:\.(?:local|prod|production|dev|development|staging))?$/i;
const EXCLUDED_ENV_FILE_PATTERN = /^\.env\.(?:example|sample|template)$/i;

const PHP_INCLUDE_PATTERN =
    /(?:require|include)(?:_once)?\s*\(?\s*(?:(?:__DIR__|dirname\(\s*__FILE__\s*\))\s*\.\s*)?['"]([^'"\n]+\.php)['"]\s*\)?/g;
const JS_TS_IMPORT_PATTERN = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"](\.[^'"\n]+)['"]/g;
const PYTHON_RELATIVE_IMPORT_PATTERN = /^[ \t]*from[ \t]+(\.+)([\w.]*)[ \t]+import/gm;
const EXPLICIT_REPO_PATH_PATTERN =
    /\b([a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+\.(?:php|ts|tsx|js|jsx|py|go|java|rb|yml|yaml|json|ini|conf))\b/g;

function normalizeRepoPath(rawPath: string): string {
    return rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

function isSafeRelativePath(candidatePath: string): boolean {
    if (!candidatePath || candidatePath.startsWith("/") || candidatePath.startsWith("..")) return false;
    return true;
}

function resolveRelativeCandidateList(sourcePath: string, rawTarget: string): string[] {
    const sourceDir = posix.dirname(sourcePath);
    const cleaned = rawTarget.replace(/\\/g, "/");
    const joined = posix.normalize(posix.join(sourceDir, cleaned));
    const list: string[] = [];
    if (isSafeRelativePath(joined)) list.push(joined);

    const trimmedLeadingSlash = cleaned.replace(/^\/+/, "");
    if (trimmedLeadingSlash !== cleaned) {
        const joinedFromDir = posix.normalize(posix.join(sourceDir, trimmedLeadingSlash));
        if (isSafeRelativePath(joinedFromDir) && !list.includes(joinedFromDir)) {
            list.push(joinedFromDir);
        }
    }
    return list;
}

function extractCandidateEntryList(
    sourcePath: string,
    content: string,
    diffText: string,
): { pathList: string[]; reason: string }[] {
    const entryList: { pathList: string[]; reason: string }[] = [];
    const includeReason = `Directly included by ${sourcePath}. Read to verify helper behavior, defaults, return values, and shared state.`;
    const referenceReason = `Referenced by ${sourcePath}. Read to verify shared configuration or helper behavior.`;

    // PHP require/include statements
    for (const match of content.matchAll(PHP_INCLUDE_PATTERN)) {
        const rawTarget = match[1]?.trim();
        if (!rawTarget) continue;
        const candidateList = resolveRelativeCandidateList(sourcePath, rawTarget);
        const rootFallback = normalizeRepoPath(rawTarget);
        if (isSafeRelativePath(rootFallback) && !candidateList.includes(rootFallback)) {
            candidateList.push(rootFallback);
        }
        if (candidateList.length > 0) {
            entryList.push({ pathList: candidateList, reason: includeReason });
        }
    }

    // JS/TS relative imports and requires
    for (const match of content.matchAll(JS_TS_IMPORT_PATTERN)) {
        const rawTarget = match[1]?.trim();
        if (!rawTarget) continue;
        const baseList = resolveRelativeCandidateList(sourcePath, rawTarget);
        const expandedList: string[] = [];
        for (const base of baseList) {
            expandedList.push(base);
            if (/\.js$/i.test(base)) {
                expandedList.push(base.replace(/\.js$/i, ".ts"));
                expandedList.push(base.replace(/\.js$/i, ".tsx"));
            } else if (!/\.[a-z0-9]+$/i.test(posix.basename(base))) {
                for (const ext of JS_TS_EXTENSION_LIST) {
                    expandedList.push(`${base}${ext}`);
                }
            }
        }
        if (expandedList.length > 0) {
            entryList.push({ pathList: expandedList, reason: includeReason });
        }
    }

    // Python relative imports
    const sourceDir = posix.dirname(sourcePath);
    for (const match of content.matchAll(PYTHON_RELATIVE_IMPORT_PATTERN)) {
        const dotPrefix = match[1] ?? "";
        const moduleName = match[2] ?? "";
        const levelUpList = dotPrefix.length > 1 ? Array<string>(dotPrefix.length - 1).fill("..") : [];
        const baseDir = posix.join(sourceDir, ...levelUpList);
        const moduleRelPath = moduleName ? moduleName.replaceAll(".", "/") : "";
        const targetBase = posix.normalize(moduleRelPath ? posix.join(baseDir, moduleRelPath) : baseDir);
        const candidateList = [`${targetBase}.py`, `${targetBase}/__init__.py`].filter(isSafeRelativePath);
        if (candidateList.length > 0) {
            entryList.push({ pathList: candidateList, reason: includeReason });
        }
    }

    // Explicit repo-relative file paths mentioned in changed file content or diff text
    const combinedText = diffText ? `${content}\n${diffText}` : content;
    for (const match of combinedText.matchAll(EXPLICIT_REPO_PATH_PATTERN)) {
        const candidate = normalizeRepoPath(match[1] ?? "");
        if (!isSafeRelativePath(candidate)) continue;
        entryList.push({ pathList: [candidate], reason: referenceReason });
    }

    return entryList;
}

export async function discoverLocalReviewContext(
    workspace: Workspace,
    changedPathList: string[],
    diffTextList: string[],
): Promise<LocalContextDiscovery> {
    const normalizedChangedList = changedPathList.map(normalizeRepoPath).filter(Boolean);
    const changedPathSet = new Set(normalizedChangedList);
    const relatedList: LocalRelatedFile[] = [];
    const relatedBySourceMap = new Map<string, LocalRelatedFile[]>();
    const hygieneNoteList: string[] = [];

    const readCheckCache = new Map<string, boolean>();
    const seenRelatedPathSet = new Set<string>();

    async function existsAtHead(candidatePath: string): Promise<boolean> {
        const cached = readCheckCache.get(candidatePath);
        if (cached !== undefined) return cached;
        const ok = await workspace
            .read(candidatePath)
            .then(() => true)
            .catch(() => false);
        readCheckCache.set(candidatePath, ok);
        return ok;
    }

    function addRelatedFile(sourceKey: string, item: LocalRelatedFile): boolean {
        if (changedPathSet.has(item.path)) return false;
        const list = relatedBySourceMap.get(sourceKey) ?? [];
        if (!list.some((existing) => existing.path === item.path)) {
            list.push(item);
            relatedBySourceMap.set(sourceKey, list);
        }
        if (seenRelatedPathSet.has(item.path)) return true;
        if (relatedList.length >= MAX_RELATED_FILE_COUNT) return false;
        seenRelatedPathSet.add(item.path);
        relatedList.push(item);
        return true;
    }

    const inspectablePathList = normalizedChangedList
        .filter((filePath) => !isGeneratedPath(filePath))
        .slice(0, MAX_CHANGED_FILE_READ_COUNT);

    for (const [index, sourcePath] of inspectablePathList.entries()) {
        if (relatedList.length >= MAX_RELATED_FILE_COUNT) break;
        let content = "";
        try {
            content = (await workspace.read(sourcePath)).slice(0, MAX_CHANGED_FILE_CHAR_COUNT);
        } catch {
            continue;
        }
        const diffText = diffTextList[index] ?? "";
        const candidateEntryList = extractCandidateEntryList(sourcePath, content, diffText);

        for (const entry of candidateEntryList) {
            if (relatedList.length >= MAX_RELATED_FILE_COUNT) break;
            for (const candidatePath of entry.pathList) {
                if (changedPathSet.has(candidatePath)) continue;
                if (seenRelatedPathSet.has(candidatePath)) {
                    addRelatedFile(sourcePath, { path: candidatePath, reason: entry.reason });
                    break;
                }
                if (await existsAtHead(candidatePath)) {
                    addRelatedFile(sourcePath, { path: candidatePath, reason: entry.reason });
                    break;
                }
            }
        }
    }

    const shouldCheckEnvHygiene =
        normalizedChangedList.some((filePath) => ENV_TRIGGER_PATH_PATTERN.test(filePath)) ||
        diffTextList.some((text) => ENV_TRIGGER_TEXT_PATTERN.test(text));

    if (shouldCheckEnvHygiene) {
        try {
            const rootEntryList = await workspace.list("");
            const rootFileNameList = rootEntryList
                .filter((entry) => entry.type === "file")
                .map((entry) => entry.name);

            if (rootFileNameList.includes(".gitignore")) {
                addRelatedFile("*", {
                    path: ".gitignore",
                    reason: "Verify environment and secret files are ignored by Git.",
                });
            } else {
                hygieneNoteList.push("Repository root has no .gitignore file.");
            }

            for (const fileName of rootFileNameList) {
                if (EXCLUDED_ENV_FILE_PATTERN.test(fileName)) continue;
                if (!TRACKED_ENV_FILE_PATTERN.test(fileName)) continue;
                hygieneNoteList.push(
                    `File ${fileName} is present in the PR git checkout (tracked in version control). Verify whether secrets documented for ${fileName} risk accidental commit.`,
                );
            }
        } catch {
            // Root listing is best-effort only.
        }
    }

    return { relatedList, relatedBySourceMap, hygieneNoteList };
}

export function buildLocalContextPrompt(discovery: LocalContextDiscovery): string {
    if (discovery.relatedList.length === 0 && discovery.hygieneNoteList.length === 0) {
        return "";
    }
    const lineList = ["# Local dependency and config context"];
    if (discovery.relatedList.length > 0) {
        lineList.push("Discovered local files referenced by the changed files:");
        for (const item of discovery.relatedList) {
            lineList.push(`- \`${item.path}\` — ${item.reason}`);
        }
    }
    if (discovery.hygieneNoteList.length > 0) {
        if (discovery.relatedList.length > 0) lineList.push("");
        lineList.push("Repository config and secret hygiene observations:");
        for (const note of discovery.hygieneNoteList) {
            lineList.push(`- ${note}`);
        }
    }
    return lineList.join("\n");
}
