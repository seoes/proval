import { createHash } from "node:crypto";

export type KnowledgeChunkDraft = {
    chunkIndex: number;
    headingPath: string;
    content: string;
    contentHash: string;
};

export const KNOWLEDGE_CHUNK_MAX_CHAR = 2200;
export const KNOWLEDGE_CHUNK_MIN_MERGE_CHAR = 250;
export const KNOWLEDGE_CHUNK_CODE_HARD_CAP = 4000;

type HeadingEntry = {
    level: number;
    text: string;
};

type FenceState = {
    char: "`" | "~";
    length: number;
};

type SectionDraft = {
    headingPath: string;
    content: string;
};

type ContentBlock = {
    text: string;
    isCode: boolean;
};

const BLOCK_SEPARATOR = "\n\n";

export function computeChunkContentHash(
    title: string,
    headingPath: string,
    content: string,
): string {
    return createHash("sha256")
        .update(`${title}\n${headingPath}\n${content}`, "utf8")
        .digest("hex");
}

function stripLeadingFrontmatter(normalized: string): string {
    const match = /^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)/.exec(normalized);
    if (!match) return normalized;
    return normalized.slice(match[0].length);
}

function parseFenceOpen(line: string): FenceState | null {
    const match = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!match) return null;
    const marker = match[1];
    const info = match[2] ?? "";
    const char = marker[0] as "`" | "~";
    if (char === "`" && info.includes("`")) {
        return null;
    }
    return { char, length: marker.length };
}

function isFenceClose(line: string, state: FenceState): boolean {
    const match = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(line);
    if (!match) return false;
    const marker = match[1];
    return marker[0] === state.char && marker.length >= state.length;
}

function parseAtxHeading(line: string): HeadingEntry | null {
    const match = /^ {0,3}(#{1,4})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (!match) return null;
    const text = match[2].trim();
    if (!text) return null;
    return { level: match[1].length, text };
}

function segmentHeadingSectionList(markdown: string): SectionDraft[] {
    const sectionList: SectionDraft[] = [];
    const headingStack: HeadingEntry[] = [];
    let fenceState: FenceState | null = null;
    let currentHeadingPath = "";
    let currentLineList: string[] = [];

    const flushCurrent = (): void => {
        const content = currentLineList.join("\n").trim();
        currentLineList = [];
        if (!content) return;
        sectionList.push({
            headingPath: currentHeadingPath,
            content,
        });
    };

    for (const line of markdown.split("\n")) {
        if (fenceState) {
            currentLineList.push(line);
            if (isFenceClose(line, fenceState)) {
                fenceState = null;
            }
            continue;
        }

        const opened = parseFenceOpen(line);
        if (opened) {
            fenceState = opened;
            currentLineList.push(line);
            continue;
        }

        const heading = parseAtxHeading(line);
        if (heading) {
            flushCurrent();
            while (
                headingStack.length > 0 &&
                headingStack[headingStack.length - 1].level >= heading.level
            ) {
                headingStack.pop();
            }
            headingStack.push(heading);
            currentHeadingPath = headingStack.map((entry) => entry.text).join(" > ");
            currentLineList.push(line);
            continue;
        }

        currentLineList.push(line);
    }

    flushCurrent();
    return sectionList;
}

function parseContentBlockList(content: string): ContentBlock[] {
    const blockList: ContentBlock[] = [];
    let fenceState: FenceState | null = null;
    let proseLineList: string[] = [];
    let codeLineList: string[] = [];

    const flushProse = (): void => {
        const text = proseLineList.join("\n").trim();
        proseLineList = [];
        if (!text) return;
        blockList.push({ text, isCode: false });
    };

    const flushCode = (): void => {
        const text = codeLineList.join("\n").trim();
        codeLineList = [];
        if (!text) return;
        blockList.push({ text, isCode: true });
    };

    for (const line of content.split("\n")) {
        if (fenceState) {
            codeLineList.push(line);
            if (isFenceClose(line, fenceState)) {
                fenceState = null;
                flushCode();
            }
            continue;
        }

        const opened = parseFenceOpen(line);
        if (opened) {
            flushProse();
            fenceState = opened;
            codeLineList.push(line);
            continue;
        }

        if (line.trim() === "") {
            flushProse();
            continue;
        }

        proseLineList.push(line);
    }

    flushProse();
    flushCode();
    return blockList;
}

function splitLongLineList(lineList: string[], maxChar: number): string[] {
    const chunkList: string[] = [];
    let current = "";

    const flush = (): void => {
        const trimmed = current.trim();
        current = "";
        if (!trimmed) return;
        chunkList.push(trimmed);
    };

    for (const line of lineList) {
        if (line.length > maxChar) {
            flush();
            for (let offset = 0; offset < line.length; offset += maxChar) {
                const slice = line.slice(offset, offset + maxChar).trim();
                if (slice) chunkList.push(slice);
            }
            continue;
        }

        if (!current) {
            current = line;
            continue;
        }

        if (current.length + 1 + line.length <= maxChar) {
            current = `${current}\n${line}`;
            continue;
        }

        flush();
        current = line;
    }

    flush();
    return chunkList;
}

function splitOversizedSection(section: SectionDraft): SectionDraft[] {
    if (section.content.length <= KNOWLEDGE_CHUNK_MAX_CHAR) {
        return [section];
    }

    const blockList = parseContentBlockList(section.content);
    const pieceList: string[] = [];

    for (const block of blockList) {
        const limit = block.isCode ? KNOWLEDGE_CHUNK_CODE_HARD_CAP : KNOWLEDGE_CHUNK_MAX_CHAR;
        if (block.text.length <= limit) {
            pieceList.push(block.text);
            continue;
        }
        pieceList.push(...splitLongLineList(block.text.split("\n"), KNOWLEDGE_CHUNK_MAX_CHAR));
    }

    const chunkList: SectionDraft[] = [];
    let current = "";

    const flush = (): void => {
        const trimmed = current.trim();
        current = "";
        if (!trimmed) return;
        chunkList.push({
            headingPath: section.headingPath,
            content: trimmed,
        });
    };

    for (const piece of pieceList) {
        const trimmedPiece = piece.trim();
        if (!trimmedPiece) continue;

        if (!current) {
            current = trimmedPiece;
            continue;
        }

        if (current.length + BLOCK_SEPARATOR.length + trimmedPiece.length <= KNOWLEDGE_CHUNK_MAX_CHAR) {
            current = `${current}${BLOCK_SEPARATOR}${trimmedPiece}`;
            continue;
        }

        flush();
        current = trimmedPiece;
    }

    flush();
    return chunkList;
}

function getParentHeadingPath(headingPath: string): string {
    const separatorIndex = headingPath.lastIndexOf(" > ");
    return separatorIndex === -1 ? "" : headingPath.slice(0, separatorIndex);
}

function isAncestorHeading(ancestor: string, candidate: string): boolean {
    return ancestor.length > 0 && candidate.startsWith(`${ancestor} > `);
}

function sharesParentHeading(first: string, second: string): boolean {
    return (
        first.length > 0 &&
        second.length > 0 &&
        getParentHeadingPath(first) === getParentHeadingPath(second)
    );
}

function pickMergeDirection(sectionList: SectionDraft[], index: number): "prev" | "next" | null {
    const current = sectionList[index];
    const prev = index > 0 ? sectionList[index - 1] : undefined;
    const next = index + 1 < sectionList.length ? sectionList[index + 1] : undefined;

    const canMergePrev =
        prev !== undefined &&
        prev.content.length + BLOCK_SEPARATOR.length + current.content.length <=
            KNOWLEDGE_CHUNK_MAX_CHAR;
    const canMergeNext =
        next !== undefined &&
        current.content.length + BLOCK_SEPARATOR.length + next.content.length <=
            KNOWLEDGE_CHUNK_MAX_CHAR;

    if (!canMergePrev && !canMergeNext) return null;

    if (canMergeNext && next && isAncestorHeading(current.headingPath, next.headingPath)) {
        return "next";
    }

    if (
        canMergePrev &&
        prev &&
        (isAncestorHeading(prev.headingPath, current.headingPath) ||
            sharesParentHeading(prev.headingPath, current.headingPath))
    ) {
        return "prev";
    }

    if (canMergeNext && next && sharesParentHeading(current.headingPath, next.headingPath)) {
        return "next";
    }

    return canMergePrev ? "prev" : "next";
}

function mergeSmallSectionList(inputList: SectionDraft[]): SectionDraft[] {
    const resultList = [...inputList];
    let index = 0;

    while (index < resultList.length) {
        const current = resultList[index];
        if (current.content.length >= KNOWLEDGE_CHUNK_MIN_MERGE_CHAR) {
            index += 1;
            continue;
        }

        const direction = pickMergeDirection(resultList, index);
        if (!direction) {
            index += 1;
            continue;
        }

        if (direction === "next") {
            const next = resultList[index + 1];
            resultList.splice(index, 2, {
                headingPath: next.headingPath || current.headingPath,
                content: `${current.content}${BLOCK_SEPARATOR}${next.content}`,
            });
            continue;
        }

        const prev = resultList[index - 1];
        resultList.splice(index - 1, 2, {
            headingPath: prev.headingPath || current.headingPath,
            content: `${prev.content}${BLOCK_SEPARATOR}${current.content}`,
        });
        index -= 1;
    }

    return resultList;
}

export function chunkMarkdownNote(
    relativePath: string,
    title: string,
    content: string,
): KnowledgeChunkDraft[] {
    void relativePath;
    const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const withoutFrontmatter = stripLeadingFrontmatter(normalized).trim();
    if (!withoutFrontmatter) {
        return [];
    }

    const sectionList = segmentHeadingSectionList(withoutFrontmatter);
    const splitList = sectionList.flatMap((section) => splitOversizedSection(section));
    const mergedList = mergeSmallSectionList(splitList);

    const draftList: KnowledgeChunkDraft[] = [];
    for (const section of mergedList) {
        const trimmedContent = section.content.trim();
        if (!trimmedContent) continue;
        draftList.push({
            chunkIndex: draftList.length,
            headingPath: section.headingPath,
            content: trimmedContent,
            contentHash: computeChunkContentHash(title, section.headingPath, trimmedContent),
        });
    }

    return draftList;
}
