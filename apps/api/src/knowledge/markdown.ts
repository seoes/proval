import { createHash } from "node:crypto";
import { posix } from "node:path";

export function computeContentHash(content: string): string {
    return createHash("sha256").update(content, "utf8").digest("hex");
}

function normalizePosixPath(value: string): string {
    const slashed = value.replace(/\\/g, "/").trim();
    if (!slashed) return "";
    const normalized = posix.normalize(slashed).replace(/^\/+/, "").replace(/\/+$/, "");
    if (normalized === ".") return "";
    return normalized;
}

function stripCodeBlocks(content: string): string {
    let result = "";
    let fenceMarker: string | null = null;

    for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trimStart();
        const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
        if (fenceMatch) {
            const marker = fenceMatch[1];
            if (!fenceMarker) {
                fenceMarker = marker[0].repeat(marker.length);
                continue;
            }
            if (trimmed.startsWith(fenceMarker)) {
                fenceMarker = null;
                continue;
            }
        }
        if (fenceMarker) continue;
        result += `${line}\n`;
    }

    return result;
}

export function extractNoteTitle(relativePath: string, content: string): string {
    const withoutFences = stripCodeBlocks(content);
    for (const line of withoutFences.split(/\r?\n/)) {
        const match = /^#\s+(.+?)\s*#*$/.exec(line.trim());
        if (match && match[1].trim()) {
            return match[1].trim();
        }
    }

    const normalized = normalizePosixPath(relativePath);
    const baseName = posix.basename(normalized || relativePath);
    const ext = posix.extname(baseName);
    return ext ? baseName.slice(0, -ext.length) : baseName;
}

export function extractRawWikiLinkList(content: string): string[] {
    const withoutFences = stripCodeBlocks(content);
    // Remove inline code spans so examples like `[[foo]]` are ignored
    const withoutInlineCode = withoutFences.replace(/`+[^`\r\n]*`+/g, "");
    const linkPattern = /\[\[([^\[\]\r\n]+)\]\]/g;
    const seen = new Set<string>();
    const result: string[] = [];

    for (const match of withoutInlineCode.matchAll(linkPattern)) {
        const rawInner = match[1].trim();
        if (!rawInner) continue;
        const withoutAlias = rawInner.split("|")[0] ?? "";
        const withoutAnchor = withoutAlias.split("#")[0] ?? "";
        const target = withoutAnchor.trim();
        if (!target || seen.has(target)) continue;
        seen.add(target);
        result.push(target);
    }

    return result;
}

export function resolveWikiLinkPath(
    fromPath: string,
    rawTarget: string,
    availablePathSet: Set<string>,
): string | null {
    const cleanRaw = rawTarget
        .split("|")[0]
        ?.split("#")[0]
        ?.replace(/\\/g, "/")
        .trim();
    if (!cleanRaw) return null;

    const fromNormalized = normalizePosixPath(fromPath);
    const fromDir = posix.dirname(fromNormalized);

    const candidateList: string[] = [];
    const relativeJoined = fromDir === "." ? cleanRaw : posix.join(fromDir, cleanRaw);
    const relativeNormalized = normalizePosixPath(relativeJoined);
    if (relativeNormalized && !relativeNormalized.startsWith("../")) {
        candidateList.push(relativeNormalized);
        if (!posix.extname(relativeNormalized)) {
            candidateList.push(`${relativeNormalized}.md`);
        }
    }

    const rootNormalized = normalizePosixPath(cleanRaw);
    if (rootNormalized && !rootNormalized.startsWith("../")) {
        candidateList.push(rootNormalized);
        if (!posix.extname(rootNormalized)) {
            candidateList.push(`${rootNormalized}.md`);
        }
    }

    const lowerAvailableMap = new Map<string, string>();
    for (const availablePath of availablePathSet) {
        lowerAvailableMap.set(availablePath.toLowerCase(), availablePath);
    }

    for (const candidate of candidateList) {
        if (availablePathSet.has(candidate)) return candidate;
        const caseMatch = lowerAvailableMap.get(candidate.toLowerCase());
        if (caseMatch) return caseMatch;
    }

    // Obsidian short-link fallback: match unique basename or suffix path
    const targetLower = rootNormalized.toLowerCase();
    const targetWithMdLower = posix.extname(targetLower) ? targetLower : `${targetLower}.md`;
    const suffixMatchList: string[] = [];
    for (const availablePath of availablePathSet) {
        const lower = availablePath.toLowerCase();
        const baseLower = posix.basename(lower);
        if (
            lower.endsWith(`/${targetLower}`) ||
            lower.endsWith(`/${targetWithMdLower}`) ||
            baseLower === targetLower ||
            baseLower === targetWithMdLower
        ) {
            suffixMatchList.push(availablePath);
        }
    }
    if (suffixMatchList.length === 1) {
        return suffixMatchList[0];
    }

    return null;
}

function normalizeScopeEntry(entry: string): string {
    return entry.replace(/\\/g, "/").trim().replace(/^\.\//, "").replace(/^\/+/, "").replace(/\/+$/, "");
}

export function isExcludedDirectoryPath(
    relativeDirPath: string,
    excludePathList: string[],
): boolean {
    const normalized = normalizePosixPath(relativeDirPath);
    if (!normalized) return false;
    const segmentList = normalized.split("/");
    for (const rawExclude of excludePathList) {
        const exclude = normalizeScopeEntry(rawExclude);
        if (!exclude || exclude === ".") continue;
        if (exclude.includes("/")) {
            if (normalized === exclude || normalized.startsWith(`${exclude}/`)) {
                return true;
            }
        } else if (segmentList.includes(exclude)) {
            return true;
        }
    }
    return false;
}

export function matchesKnowledgePath(
    relativePath: string,
    includePathList: string[],
    excludePathList: string[],
    extensionList: string[],
): boolean {
    const normalized = normalizePosixPath(relativePath);
    if (!normalized) return false;

    const normalizedExtList = (extensionList.length > 0 ? extensionList : [".md"]).map((ext) => {
        const trimmed = ext.trim().toLowerCase();
        return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
    });
    const fileExt = posix.extname(normalized).toLowerCase();
    if (!normalizedExtList.includes(fileExt)) {
        return false;
    }

    const segmentList = normalized.split("/");
    for (const rawExclude of excludePathList) {
        const exclude = normalizeScopeEntry(rawExclude);
        if (!exclude || exclude === ".") continue;
        if (exclude.includes("/")) {
            if (normalized === exclude || normalized.startsWith(`${exclude}/`)) {
                return false;
            }
        } else if (segmentList.includes(exclude)) {
            return false;
        }
    }

    if (includePathList.length === 0) return true;
    const cleanedIncludeList = includePathList.map((entry) => entry.replace(/\\/g, "/").trim());
    if (cleanedIncludeList.some((entry) => entry === "" || entry === "." || entry === "./" || entry === "/")) {
        return true;
    }

    for (const rawInclude of cleanedIncludeList) {
        const include = normalizeScopeEntry(rawInclude);
        if (!include) return true;
        if (normalized === include || normalized.startsWith(`${include}/`)) {
            return true;
        }
    }

    return false;
}
