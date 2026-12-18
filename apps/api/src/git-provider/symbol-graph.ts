import { extname, posix } from "node:path";
import { Language, Parser, Query } from "web-tree-sitter";
import { isGeneratedPath } from "../agent/pull-request/triage/rules.js";
import type { Workspace } from "./workspace.js";
import coreWasm from "web-tree-sitter/web-tree-sitter.wasm" with { type: "file" };
import typescriptWasm from "tree-sitter-wasm/typescript/tree-sitter-typescript.wasm" with { type: "file" };
import tsxWasm from "tree-sitter-wasm/tsx/tree-sitter-tsx.wasm" with { type: "file" };
import javascriptWasm from "tree-sitter-wasm/javascript/tree-sitter-javascript.wasm" with { type: "file" };
import pythonWasm from "tree-sitter-wasm/python/tree-sitter-python.wasm" with { type: "file" };
import goWasm from "tree-sitter-wasm/go/tree-sitter-go.wasm" with { type: "file" };
import javaWasm from "tree-sitter-wasm/java/tree-sitter-java.wasm" with { type: "file" };
import rubyWasm from "tree-sitter-wasm/ruby/tree-sitter-ruby.wasm" with { type: "file" };
import typescriptTag from "tree-sitter-wasm/typescript/tags.scm" with { type: "text" };
import javascriptTag from "tree-sitter-wasm/javascript/tags.scm" with { type: "text" };
import pythonTag from "tree-sitter-wasm/python/tags.scm" with { type: "text" };
import goTag from "tree-sitter-wasm/go/tags.scm" with { type: "text" };
import javaTag from "tree-sitter-wasm/java/tags.scm" with { type: "text" };
import rubyTag from "tree-sitter-wasm/ruby/tags.scm" with { type: "text" };

// The upstream tags queries skip plain variables, so these add module level variables and class fields.
// Function local variables stay out on purpose because they would flood the changed definition list.
const JAVASCRIPT_VARIABLE_TAG = [
    "(program (lexical_declaration (variable_declarator name: (identifier) @name) @definition.variable))",
    "(program (variable_declaration (variable_declarator name: (identifier) @name) @definition.variable))",
    "(program (export_statement declaration: (lexical_declaration (variable_declarator name: (identifier) @name) @definition.variable)))",
    "(program (export_statement declaration: (variable_declaration (variable_declarator name: (identifier) @name) @definition.variable)))",
]
    // `var x = require("./m").x` binds an import, not a definition of its own.
    .map((pattern) => `(${pattern} (#not-match? @definition.variable "= *require *[(]"))`)
    .join("\n");
// The TypeScript tags query only covers signatures, so it extends the JavaScript one.
const TYPESCRIPT_TAG = [
    typescriptTag,
    javascriptTag,
    JAVASCRIPT_VARIABLE_TAG,
    "(public_field_definition name: (property_identifier) @name) @definition.variable",
    "(type_alias_declaration name: (type_identifier) @name) @definition.type",
    "(enum_declaration name: (identifier) @name) @definition.enum",
].join("\n");

/** True when the last two segments of an import path match the module path, so a same named file elsewhere does not count. */
function isSameModuleTail(importPath: string, modulePath: string): boolean {
    const importList = importPath.split("/").filter(Boolean);
    const moduleList = modulePath.split("/").filter(Boolean);
    const count = Math.min(2, moduleList.length);
    return importList.length >= count && importList.slice(-count).join("/") === moduleList.slice(-count).join("/");
}

// Each language says whether a caller file reaches the top level definitions of a definition file,
// through an import, a shared package or namespace, or a naming convention. Both files come parsed,
// so a new language reads whatever it needs, such as package declarations or identifiers.
// ponytail: import statements are matched with regular expressions and compared by their last two path segments,
// not resolved through tsconfig paths, package roots or build files.
const JAVASCRIPT_MODULE = {
    isImported: (caller: ParsedFile, definition: ParsedFile) => {
        const filePath = definition.path.slice(0, definition.path.length - extname(definition.path).length);
        const modulePath = posix.basename(filePath) === "index" ? posix.dirname(filePath) : filePath;
        return [...caller.content.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'`]([^"'`\n]+)["'`]/g)].some(
            ([, specifier]) => {
                const importPath = specifier.replace(/\.[cm]?[jt]sx?$/, "").replace(/\/index$/, "");
                return isSameModuleTail(
                    importPath.startsWith(".") ? posix.join(posix.dirname(caller.path), importPath) : importPath,
                    modulePath,
                );
            },
        );
    },
};

const LANGUAGE_LIST = [
    { extList: [".ts", ".mts", ".cts"], wasm: typescriptWasm, tag: TYPESCRIPT_TAG, ...JAVASCRIPT_MODULE },
    { extList: [".tsx"], wasm: tsxWasm, tag: TYPESCRIPT_TAG, ...JAVASCRIPT_MODULE },
    {
        extList: [".js", ".jsx", ".mjs", ".cjs"],
        wasm: javascriptWasm,
        tag: [
            javascriptTag,
            JAVASCRIPT_VARIABLE_TAG,
            "(field_definition property: (property_identifier) @name) @definition.variable",
        ].join("\n"),
        ...JAVASCRIPT_MODULE,
    },
    {
        extList: [".py"],
        wasm: pythonWasm,
        // The upstream query already covers module level assignments as constants.
        tag: pythonTag,
        isImported: (caller: ParsedFile, definition: ParsedFile) => {
            const filePath = definition.path.slice(0, -".py".length);
            const modulePath = posix.basename(filePath) === "__init__" ? posix.dirname(filePath) : filePath;
            const callerDirectory = posix.dirname(caller.path);
            const importPathList: string[] = [];
            // `from ..auth.session import create, close` also imports submodules named like the imported names.
            // An absolute import may also name a sibling module, since a script runs with its own directory on sys.path.
            for (const [, dot, module, groupText, lineText] of caller.content.matchAll(
                /^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(?:\(([^)]*)\)|([^\n#]+))/gm,
            )) {
                const baseList = dot
                    ? [posix.join(callerDirectory, ...Array<string>(dot.length - 1).fill(".."))]
                    : ["", callerDirectory];
                for (const base of baseList) {
                    const root = posix.join(base, module.replaceAll(".", "/"));
                    importPathList.push(root);
                    for (const name of (groupText ?? lineText).split(",")) {
                        const imported = name.trim().split(/\s+/)[0];
                        if (imported) importPathList.push(posix.join(root, imported));
                    }
                }
            }
            for (const [, module] of caller.content.matchAll(/^[ \t]*import[ \t]+([\w.]+)/gm)) {
                const importPath = module.replaceAll(".", "/");
                importPathList.push(importPath, posix.join(callerDirectory, importPath));
            }
            return importPathList.some((importPath) => isSameModuleTail(importPath, modulePath));
        },
    },
    {
        extList: [".go"],
        wasm: goWasm,
        tag: [
            goTag,
            "(method_elem name: (field_identifier) @name) @definition.method",
            // Only fields of top level struct types, so a table test's anonymous struct is not a definition.
            "(source_file (type_declaration (type_spec type: (struct_type (field_declaration_list (field_declaration name: (field_identifier) @name) @definition.variable)))))",
            "(source_file (const_declaration (const_spec name: (identifier) @name) @definition.variable))",
            "(source_file (var_declaration (var_spec name: (identifier) @name) @definition.variable))",
            "(source_file (var_declaration (var_spec_list (var_spec name: (identifier) @name) @definition.variable)))",
        ].join("\n"),
        // A Go package is its directory. Files in it share scope, and callers elsewhere import the directory path.
        isImported: (caller: ParsedFile, definition: ParsedFile) => {
            const directory = posix.dirname(definition.path);
            if (posix.dirname(caller.path) === directory) return true;
            // A root package is imported by the module path from go.mod, which ends with the package name, not a directory.
            const modulePath = directory === "." ? /^package[ \t]+(\w+)/m.exec(definition.content)?.[1] : directory;
            if (!modulePath) return false;
            return [
                ...[...caller.content.matchAll(/\bimport\s*\(([^)]*)\)/g)].flatMap(([, block]) =>
                    [...block.matchAll(/"([^"]+)"/g)].map(([, importPath]) => importPath),
                ),
                ...[...caller.content.matchAll(/\bimport\s+(?:[\w.]+\s+)?"([^"]+)"/g)].map(
                    ([, importPath]) => importPath,
                ),
            ].some((importPath) =>
                // A major version suffix only follows the module path, while `api/v2` elsewhere is a real directory.
                isSameModuleTail(directory === "." ? importPath.replace(/\/v\d+$/, "") : importPath, modulePath),
            );
        },
    },
    {
        extList: [".java"],
        wasm: javaWasm,
        tag: [
            javaTag,
            "(enum_declaration name: (identifier) @name) @definition.enum",
            "(record_declaration name: (identifier) @name) @definition.class",
            "(annotation_type_declaration name: (identifier) @name) @definition.interface",
            "(annotation_type_element_declaration name: (identifier) @name) @definition.method",
            "(constructor_declaration name: (identifier) @name) @definition.method",
            "(enum_constant name: (identifier) @name) @definition.constant",
            "(field_declaration declarator: (variable_declarator name: (identifier) @name)) @definition.variable",
            "(constant_declaration declarator: (variable_declarator name: (identifier) @name)) @definition.variable",
        ].join("\n"),
        // A Java package spans source roots like src/main/java and src/test/java, so the package declaration decides.
        // Imports name the class by its full name, covering `a.b.Class`, `static a.b.Class.member`, `a.b.Class.Inner` and `a.b.*`.
        isImported: (caller: ParsedFile, definition: ParsedFile) => {
            const packageOf = (file: ParsedFile) =>
                (/^[ \t]*package[ \t]+([\w.]+)[ \t]*;/m.exec(file.content)?.[1] ?? "").replaceAll(".", "/");
            const packagePath = packageOf(definition);
            if (packageOf(caller) === packagePath) return true;
            const classPath = posix.join(packagePath, posix.basename(definition.path, ".java"));
            return [...caller.content.matchAll(/^[ \t]*import[ \t]+(?:static[ \t]+)?([\w.]+?)(\.\*)?[ \t]*;/gm)].some(
                ([, name, wildcard]) => {
                    const importPath = name.replaceAll(".", "/");
                    return (
                        importPath === classPath ||
                        importPath.startsWith(`${classPath}/`) ||
                        (wildcard !== undefined && importPath === packagePath)
                    );
                },
            );
        },
    },
    {
        extList: [".rb"],
        wasm: rubyWasm,
        tag: [rubyTag, "(assignment left: (constant) @name) @definition.variable"].join("\n"),
        // Rails autoloads `session_service.rb` as `SessionService` without any require, so the constant counts too.
        // `lib/sinatra/base.rb` defines Sinatra::Base, so a caller must name Sinatra as well, not just any Base.
        isImported: (caller: ParsedFile, definition: ParsedFile) => {
            const modulePath = definition.path.slice(0, -".rb".length);
            const constant = posix
                .basename(modulePath)
                .split("_")
                .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
                .join("");
            const constantList = (
                definition.definitionList.find((item) => item.name === constant)?.qualifiedName ?? constant
            ).split(".");
            return (
                constantList.every(
                    (name) =>
                        caller.identifierMap.has(name) || caller.definitionList.some((item) => item.name === name),
                ) ||
                [...caller.content.matchAll(/\b(require_relative|require|load)\s*\(?\s*["']([^"']+)["']/g)].some(
                    ([, method, specifier]) => {
                        const importPath = specifier.replace(/\.rb$/, "");
                        return isSameModuleTail(
                            method === "require_relative"
                                ? posix.join(posix.dirname(caller.path), importPath)
                                : importPath,
                            modulePath,
                        );
                    },
                )
            );
        },
    },
];

// Kinds whose change is a value change, so they never report a signature change.
const VARIABLE_KIND_LIST = ["variable", "constant"];

const FILE_SIZE_LIMIT = 512 * 1024;
const CHANGED_FILE_LIMIT = 50;
const CHANGED_SYMBOL_LIMIT = 60;
const BUILD_TIME_LIMIT_MS = 10_000;
const GREP_MATCH_LIMIT = 2000;
const CANDIDATE_FILE_LIMIT = 100;
const SUMMARY_LINE_LIMIT = 40;
const RESULT_USAGE_LIMIT = 20;
const RESULT_SYMBOL_LIMIT = 20;
const DEFINED_SYMBOL_LIMIT = 100;
const REFERENCE_FILE_LIMIT = 30;
const REFERENCE_USAGE_LIMIT = 5;
const CHANGE_ORDER = ["signature", "removed", "modified", "added"] as const;
const CHANGE_LABEL = {
    signature: "signature changed",
    removed: "removed",
    modified: "body changed",
    added: "added",
};

type CodeChange = (typeof CHANGE_ORDER)[number];

type CodeDefinition = {
    name: string;
    qualifiedName: string;
    kind: string;
    line: number;
    startIndex: number;
    endIndex: number;
    header: string;
    text: string;
};

type CodeSymbol = Pick<CodeDefinition, "name" | "qualifiedName" | "kind" | "line"> & {
    path: string;
    change: CodeChange;
};

/** A file that uses definitions changed in a review unit, with the using lines. */
export type CodeReference = {
    path: string;
    inPullRequest: boolean;
    usageList: { line: number; symbol: string; change: CodeChange; enclosing: string | null }[];
    omittedUsageCount: number;
};

type SymbolUsage = {
    path: string;
    line: number;
    text: string;
    enclosing: string | null;
    confidence: "high" | "low";
};

type ParsedFile = {
    path: string;
    content: string;
    definitionList: CodeDefinition[];
    /** Identifier occurrences by name with their line and enclosing definition, excluding definition names. */
    identifierMap: Map<string, { line: number; enclosing: string | null }[]>;
};

let parserPromise: Promise<Parser> | null = null;
const languageMap = new Map<(typeof LANGUAGE_LIST)[number], Promise<{ language: Language; query: Query }>>();

function findLanguage(path: string) {
    return LANGUAGE_LIST.find((item) => item.extList.includes(extname(path).toLowerCase())) ?? null;
}

/** Parses source with the tags query. Returns null for a language without a grammar. */
async function parseSource(path: string, content: string): Promise<ParsedFile | null> {
    const entry = findLanguage(path);
    if (!entry) return null;
    parserPromise ??= (async () => {
        await Parser.init({ wasmBinary: await Bun.file(coreWasm).bytes() });
        return new Parser();
    })();
    // Language.load needs the core runtime that Parser.init loads.
    const parser = await parserPromise;
    let languagePromise = languageMap.get(entry);
    if (!languagePromise) {
        languagePromise = (async () => {
            const language = await Language.load(await Bun.file(entry.wasm).bytes());
            return { language, query: new Query(language, entry.tag) };
        })();
        languageMap.set(entry, languagePromise);
    }
    const { language, query } = await languagePromise;
    // Parsing is synchronous, so sharing one parser across concurrent reviews is safe.
    parser.setLanguage(language);
    const tree = parser.parse(content);
    if (!tree) throw new Error(`tree-sitter could not parse ${path}`);
    try {
        const definitionList: CodeDefinition[] = [];
        const nameIndexSet = new Set<number>();
        const seenSet = new Set<string>();
        const captureList = query
            .matches(tree.rootNode)
            .flatMap((match) => {
                const nameNode = match.captures.find((capture) => capture.name === "name")?.node;
                const definitionCapture = match.captures.find((capture) => capture.name.startsWith("definition."));
                if (!nameNode || !definitionCapture) return [];
                return [
                    {
                        nameNode,
                        node: definitionCapture.node,
                        kind: definitionCapture.name.slice("definition.".length),
                    },
                ];
            })
            // `const f = () => {}` matches both a function and a variable pattern, and the function kind wins.
            .sort((a, b) => Number(VARIABLE_KIND_LIST.includes(a.kind)) - Number(VARIABLE_KIND_LIST.includes(b.kind)));
        for (const { nameNode, kind, node } of captureList) {
            const key = `${node.startIndex}:${node.endIndex}:${nameNode.text}`;
            if (seenSet.has(key)) continue;
            seenSet.add(key);
            nameIndexSet.add(nameNode.startIndex);
            const body = node.childForFieldName("body");
            // A Go method sits outside its type, so the receiver type qualifies it. `(s *Stack[T])` gives Stack.
            const receiver = node.childForFieldName("receiver")?.text.match(/(\w+)(?:\[[^\]]*\])?\s*\)$/)?.[1];
            definitionList.push({
                name: nameNode.text,
                qualifiedName: receiver ? `${receiver}.${nameNode.text}` : nameNode.text,
                kind,
                line: nameNode.startPosition.row + 1,
                startIndex: node.startIndex,
                endIndex: node.endIndex,
                // ponytail: a grammar without a body field falls back to the first line as the signature.
                header: VARIABLE_KIND_LIST.includes(kind)
                    ? ""
                    : (body ? node.text.slice(0, body.startIndex - node.startIndex) : node.text.split("\n")[0])
                          .replace(/\s+/g, " ")
                          .trim(),
                text: node.text,
            });
        }

        definitionList.sort((a, b) => a.startIndex - b.startIndex || b.endIndex - a.endIndex);
        const stack: CodeDefinition[] = [];
        for (const definition of definitionList) {
            while (stack.length > 0 && stack[stack.length - 1].endIndex < definition.endIndex) stack.pop();
            if (stack.length > 0)
                definition.qualifiedName = `${stack[stack.length - 1].qualifiedName}.${definition.name}`;
            stack.push(definition);
        }

        const identifierMap: ParsedFile["identifierMap"] = new Map();
        const cursor = tree.walk();
        try {
            walk: while (true) {
                if (cursor.gotoFirstChild()) continue;
                // Ruby class and module names are constant nodes.
                if (
                    (cursor.nodeType.includes("identifier") || cursor.nodeType === "constant") &&
                    !nameIndexSet.has(cursor.startIndex)
                ) {
                    const index = cursor.startIndex;
                    const enclosing = definitionList.findLast(
                        (definition) => definition.startIndex <= index && index < definition.endIndex,
                    );
                    const occurrenceList = identifierMap.get(cursor.nodeText) ?? [];
                    occurrenceList.push({
                        line: cursor.startPosition.row + 1,
                        enclosing: enclosing?.qualifiedName ?? null,
                    });
                    identifierMap.set(cursor.nodeText, occurrenceList);
                }
                while (!cursor.gotoNextSibling()) {
                    if (!cursor.gotoParent()) break walk;
                }
            }
        } finally {
            cursor.delete();
        }
        return { path, content, definitionList, identifierMap };
    } finally {
        tree.delete();
    }
}

/**
 * Finds the definitions a pull request changes and where they are used in the head workspace.
 * Usages are matched by identifier name with tree-sitter, so comments and strings never count,
 * but an unrelated definition with the same name can. Confidence marks that risk.
 */
export class SymbolGraph {
    public readonly symbolList: CodeSymbol[] = [];
    private isLoaded = false;
    private readonly changedPathSet = new Set<string>();
    private readonly fileMap = new Map<string, ParsedFile | null>();
    private readonly usageMap = new Map<string, SymbolUsage[] | null>();

    constructor(private readonly workspace: Workspace) {}

    /** Reads the pull request changes from the loaded workspace and traces usages of each changed definition. */
    public async load(): Promise<void> {
        if (this.isLoaded) {
            throw new Error("SymbolGraph is already loaded");
        }
        const deadline = Date.now() + BUILD_TIME_LIMIT_MS;
        const changedFileList = await this.workspace.changedFiles();
        for (const file of changedFileList) {
            for (const path of [file.oldPath, file.newPath]) if (path) this.changedPathSet.add(path);
        }
        const sourceFileList = changedFileList
            .filter((file) => {
                const path = file.newPath || file.oldPath;
                return findLanguage(path) && !isGeneratedPath(path);
            })
            .slice(0, CHANGED_FILE_LIMIT);

        const symbolList: CodeSymbol[] = [];
        for (const file of sourceFileList) {
            const path = file.deletedFile ? file.oldPath : file.newPath;
            const head = file.deletedFile ? null : await this.loadFile(path);
            // A head file too large to parse is skipped, rather than reported as removing every definition.
            if (!file.deletedFile && !head) continue;
            const baseContent = file.newFile ? "" : await this.workspace.readStart(file.oldPath);
            const base = baseContent.length > FILE_SIZE_LIMIT ? null : await parseSource(file.oldPath, baseContent);
            // A deleted file is gone from the head, so its base parse stands in when judging who imports it.
            if (file.deletedFile) this.fileMap.set(path, base);
            const headList = head?.definitionList ?? [];
            const baseList = base?.definitionList ?? [];

            const groupMap = new Map<string, { head: CodeDefinition[]; base: CodeDefinition[] }>();
            for (const [side, list] of [
                ["head", headList],
                ["base", baseList],
            ] as const) {
                for (const definition of list) {
                    const key = `${definition.kind}:${definition.qualifiedName}`;
                    const group = groupMap.get(key) ?? { head: [], base: [] };
                    group[side].push(definition);
                    groupMap.set(key, group);
                }
            }

            const fileSymbolList: CodeSymbol[] = [];
            for (const { head, base } of groupMap.values()) {
                const join = (list: CodeDefinition[], field: "header" | "text") =>
                    list.map((definition) => definition[field]).join("\n");
                const change: CodeChange | null =
                    base.length === 0
                        ? "added"
                        : head.length === 0
                          ? "removed"
                          : join(head, "header") !== join(base, "header")
                            ? "signature"
                            : join(head, "text") !== join(base, "text")
                              ? "modified"
                              : null;
                if (!change) continue;
                const { name, qualifiedName, kind, line } = head[0] ?? base[0];
                fileSymbolList.push({ path, name, qualifiedName, kind, line, change });
            }
            // A changed method also changes its class body, so keep only the innermost body change.
            symbolList.push(
                ...fileSymbolList.filter(
                    (symbol) =>
                        symbol.change !== "modified" ||
                        !fileSymbolList.some((other) => other.qualifiedName.startsWith(`${symbol.qualifiedName}.`)),
                ),
            );
        }

        symbolList.sort((a, b) => CHANGE_ORDER.indexOf(a.change) - CHANGE_ORDER.indexOf(b.change));
        this.symbolList.push(...symbolList.slice(0, CHANGED_SYMBOL_LIMIT));
        for (const symbol of this.symbolList) {
            if (Date.now() > deadline) break;
            await this.usageOf(symbol);
        }
        this.isLoaded = true;
    }

    private isGraphLoaded(): void {
        if (!this.isLoaded) {
            throw new Error("SymbolGraph is not loaded. Call load() first.");
        }
    }

    /** Prompt block listing changed definitions and how widely they are used, or null when nothing changed. */
    public summary(): string | null {
        this.isGraphLoaded();
        const lineList: string[] = [];
        let currentPath: string | null = null;
        const pathList = [...new Set(this.symbolList.map((symbol) => symbol.path))];
        const orderedList = pathList.flatMap((path) => this.symbolList.filter((symbol) => symbol.path === path));
        for (const symbol of orderedList) {
            const usageList = this.usageMap.get(`${symbol.path}:${symbol.name}`);
            const highList = usageList?.filter((usage) => usage.confidence === "high") ?? [];
            const insidePathList = [
                ...new Set(
                    highList
                        .filter((usage) => usage.path !== symbol.path && this.changedPathSet.has(usage.path))
                        .map((usage) => usage.path),
                ),
            ];
            const outsideCount = highList.filter((usage) => !this.changedPathSet.has(usage.path)).length;
            const lowCount = (usageList?.length ?? 0) - highList.length;
            if (symbol.change === "added" && insidePathList.length === 0) continue;

            if (symbol.path !== currentPath) {
                lineList.push(symbol.path);
                currentPath = symbol.path;
            }
            const changeLabel =
                symbol.change === "modified" && VARIABLE_KIND_LIST.includes(symbol.kind)
                    ? "changed"
                    : CHANGE_LABEL[symbol.change];
            lineList.push(`  ${symbol.qualifiedName} (${symbol.kind}) ${changeLabel} at line ${symbol.line}`);
            if (insidePathList.length > 0) lineList.push(`    used in this PR by ${insidePathList.join(", ")}`);
            if (usageList === null) lineList.push("    name is too short or too common to trace, use grep");
            else if (outsideCount > 0 || lowCount > 0) {
                lineList.push(
                    `    used outside this PR at ${outsideCount} place(s)${lowCount > 0 ? `, plus ${lowCount} uncertain match(es)` : ""}`,
                );
            }
        }
        if (lineList.length === 0) return null;
        const shownList =
            lineList.length > SUMMARY_LINE_LIMIT
                ? [
                      ...lineList.slice(0, SUMMARY_LINE_LIMIT),
                      "… more changed definitions, call find_code_reference per file",
                  ]
                : lineList;
        return [
            "# Symbol graph",
            "",
            "Definitions this pull request changes, found by syntax parsing. Usages are matched by name, so confirm a usage before reporting it. Call find_code_reference with a path and an optional symbol for exact places.",
            "",
            ...shownList,
        ].join("\n");
    }

    /** Backs the find_code_reference tool. */
    public async query(path: string, symbol?: string): Promise<unknown> {
        this.isGraphLoaded();
        const normalizedPath = path.replace(/^\.?\/+/, "");
        if (!findLanguage(normalizedPath)) {
            return {
                error: `Symbol graph is not available for ${extname(normalizedPath) || normalizedPath} files. Use grep instead.`,
            };
        }
        let targetList: (Omit<CodeSymbol, "change"> & { change: CodeChange | null })[] = this.symbolList.filter(
            (item) =>
                item.path === normalizedPath && (!symbol || item.name === symbol || item.qualifiedName === symbol),
        );
        if (targetList.length === 0) {
            let file: ParsedFile | null;
            try {
                file = await this.loadFile(normalizedPath);
            } catch (error) {
                return { error: error instanceof Error ? error.message : String(error) };
            }
            if (!file) return { error: `${normalizedPath} is generated or too large to parse. Use grep instead.` };
            // Functions and types come before fields and variables, so a large struct does not push methods past the limit.
            const definedSymbolList = [
                ...new Set(
                    file.definitionList
                        .toSorted(
                            (a, b) =>
                                Number(VARIABLE_KIND_LIST.includes(a.kind)) -
                                Number(VARIABLE_KIND_LIST.includes(b.kind)),
                        )
                        .map((definition) => definition.qualifiedName),
                ),
            ];
            if (!symbol) {
                return {
                    path: normalizedPath,
                    definedSymbolList: definedSymbolList.slice(0, DEFINED_SYMBOL_LIMIT),
                    omittedCount: Math.max(0, definedSymbolList.length - DEFINED_SYMBOL_LIMIT),
                    message:
                        "This pull request changes no definition in this file. Call again with one of these symbols.",
                };
            }
            targetList = file.definitionList
                .filter((definition) => definition.name === symbol || definition.qualifiedName === symbol)
                .map(({ name, qualifiedName, kind, line }) => ({
                    path: normalizedPath,
                    name,
                    qualifiedName,
                    kind,
                    line,
                    change: null,
                }));
            if (targetList.length === 0) {
                return {
                    error: `No definition named ${symbol} in ${normalizedPath}. Defined symbols: ${definedSymbolList.slice(0, DEFINED_SYMBOL_LIMIT).join(", ")}${definedSymbolList.length > DEFINED_SYMBOL_LIMIT ? ` … and ${definedSymbolList.length - DEFINED_SYMBOL_LIMIT} more` : ""}`,
                };
            }
        }

        const symbolResultList = [];
        for (const target of targetList.slice(0, RESULT_SYMBOL_LIMIT)) {
            const usageList = await this.usageOf(target);
            symbolResultList.push({
                symbol: target.qualifiedName,
                kind: target.kind,
                line: target.line,
                change: target.change,
                usageList: (usageList ?? []).slice(0, RESULT_USAGE_LIMIT).map((usage) => ({
                    ...usage,
                    inPullRequest: this.changedPathSet.has(usage.path),
                })),
                omittedCount: Math.max(0, (usageList?.length ?? 0) - RESULT_USAGE_LIMIT),
                ...(usageList === null
                    ? { note: "Name is too short or too common to trace. Use grep with more context." }
                    : {}),
            });
        }
        return { path: normalizedPath, symbolList: symbolResultList };
    }

    /**
     * High confidence usages of the definitions changed in pathList, grouped by the using file outside pathList.
     * Stronger changes and files outside the pull request come first, capped at REFERENCE_FILE_LIMIT files.
     */
    public referenceOf(pathList: string[]): CodeReference[] {
        this.isGraphLoaded();
        const pathSet = new Set(pathList);
        const entryList = this.symbolList
            .filter((symbol) => pathSet.has(symbol.path))
            .flatMap((symbol) =>
                (this.usageMap.get(`${symbol.path}:${symbol.name}`) ?? [])
                    .filter((usage) => usage.confidence === "high" && !pathSet.has(usage.path))
                    .map((usage) => ({ symbol, usage, inPullRequest: this.changedPathSet.has(usage.path) })),
            )
            .sort(
                (a, b) =>
                    CHANGE_ORDER.indexOf(a.symbol.change) - CHANGE_ORDER.indexOf(b.symbol.change) ||
                    Number(a.inPullRequest) - Number(b.inPullRequest) ||
                    a.usage.path.localeCompare(b.usage.path) ||
                    a.usage.line - b.usage.line,
            );

        const referenceMap = new Map<string, CodeReference>();
        for (const { symbol, usage, inPullRequest } of entryList) {
            let reference = referenceMap.get(usage.path);
            if (!reference) {
                if (referenceMap.size >= REFERENCE_FILE_LIMIT) continue;
                reference = { path: usage.path, inPullRequest, usageList: [], omittedUsageCount: 0 };
                referenceMap.set(usage.path, reference);
            }
            if (reference.usageList.length >= REFERENCE_USAGE_LIMIT) {
                reference.omittedUsageCount++;
                continue;
            }
            reference.usageList.push({
                line: usage.line,
                symbol: symbol.qualifiedName,
                change: symbol.change,
                enclosing: usage.enclosing,
            });
        }
        return [...referenceMap.values()];
    }

    /** Head file parse, cached for the review. Null for an unsupported, generated or oversized file. */
    private async loadFile(path: string): Promise<ParsedFile | null> {
        const cached = this.fileMap.get(path);
        if (cached !== undefined) return cached;
        let file: ParsedFile | null = null;
        if (findLanguage(path) && !isGeneratedPath(path)) {
            const content = await this.workspace.read(path);
            if (content.length <= FILE_SIZE_LIMIT) file = await parseSource(path, content);
        }
        this.fileMap.set(path, file);
        return file;
    }

    /** Usages sorted high confidence first, or null when the name matches too many files to trace. */
    private async usageOf(symbol: Pick<CodeSymbol, "path" | "name">): Promise<SymbolUsage[] | null> {
        const key = `${symbol.path}:${symbol.name}`;
        const cached = this.usageMap.get(key);
        if (cached !== undefined) return cached;

        let usageList: SymbolUsage[] | null = null;
        const escaped = symbol.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const matchList =
            symbol.name.length < 3
                ? []
                : (await this.workspace.grep(`\\b${escaped}\\b`, { lineLimit: GREP_MATCH_LIMIT })).matchList;
        const pathSet = new Set(matchList.map((match) => match.path).filter((path) => findLanguage(path)));
        if (symbol.name.length >= 3 && matchList.length < GREP_MATCH_LIMIT && pathSet.size <= CANDIDATE_FILE_LIMIT) {
            usageList = [];
            const definitionFile = this.fileMap.get(symbol.path);
            if (!definitionFile) throw new Error(`${symbol.path} is not parsed, but ${symbol.name} was found in it`);
            for (const path of pathSet) {
                const file = await this.loadFile(path);
                // A file too large to parse keeps its grep lines as uncertain matches, since comments and strings count there.
                if (!file && !isGeneratedPath(path)) {
                    for (const match of matchList) {
                        if (match.path !== path) continue;
                        usageList.push({
                            path,
                            line: match.line,
                            text: match.text.trim().slice(0, 200),
                            enclosing: null,
                            confidence: "low",
                        });
                    }
                    continue;
                }
                const occurrenceList = file?.identifierMap.get(symbol.name);
                if (!file || !occurrenceList) continue;
                const lineList = file.content.split("\n");
                // A same named definition in the caller wins over an import or a shared package, since the caller most likely uses its own.
                const confidence =
                    path === symbol.path
                        ? "high"
                        : file.definitionList.some((definition) => definition.name === symbol.name)
                          ? "low"
                          : findLanguage(path)?.isImported(file, definitionFile)
                            ? "high"
                            : "low";
                for (const occurrence of occurrenceList) {
                    usageList.push({
                        path,
                        line: occurrence.line,
                        text: (lineList[occurrence.line - 1] ?? "").trim().slice(0, 200),
                        enclosing: occurrence.enclosing,
                        confidence,
                    });
                }
            }
            usageList.sort(
                (a, b) =>
                    Number(a.confidence === "low") - Number(b.confidence === "low") ||
                    a.path.localeCompare(b.path) ||
                    a.line - b.line,
            );
        }
        this.usageMap.set(key, usageList);
        return usageList;
    }
}
