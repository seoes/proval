import type { AgentTool } from "../../llm/loop.js";
import type { SymbolGraph } from "../../../git-provider/symbol-graph.js";
import { UNTRUSTED_WARNING_TOOL_PROMPT } from "../../shared/prompt/untrusted-warning.prompt.js";

export function findCodeReferenceTool(symbolGraph: SymbolGraph): AgentTool {
    return {
        name: "find_code_reference",
        description: [
            "Find where code in a file is referenced in the head workspace. Covers functions, methods, classes, types, module level variables and constants, and class fields.",
            "Syntax parsing excludes comments and strings.",
            "Without symbol, returns the definitions this pull request changed in the file with their usages.",
            "Usages are matched by name, so confidence low may be an unrelated definition with the same name. Confirm with get_file_content before reporting.",
            "Supports TypeScript, JavaScript, Python, Go, Java and Ruby. Use grep for other files.",
            UNTRUSTED_WARNING_TOOL_PROMPT,
        ].join(" "),
        untrustedResult: true,
        parameters: {
            type: "object",
            properties: {
                path: {
                    type: "string",
                    description: "File path that holds the definition.",
                },
                symbol: {
                    type: "string",
                    description: "Optional definition name, such as createSession or Session.create.",
                },
            },
            required: ["path"],
        },
        execute: async (args) =>
            symbolGraph.query(String(args.path), args.symbol !== undefined ? String(args.symbol) : undefined),
    };
}
