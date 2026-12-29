import type { AgentTool } from "../../llm/loop.js";

const BODY_MAX_CHARS = 24_000;

// The dashboard sandbox already blocks script and external resource. Rejecting these here tells the model
// about them, so it does not submit a page with missing parts. A link would navigate the frame away.
const FORBIDDEN_TAG_SET = new Set(
    "html head body script style link meta base a area iframe frame object embed form input button select textarea img picture source image video audio canvas".split(
        " ",
    ),
);

export function submitArtifactTool(
    name: "product" | "code" | "change",
    language: string,
    save: (body: string) => Promise<void>,
): AgentTool {
    return {
        name: `submit_${name}_artifact`,
        description: [
            `Submit the finished ${name} page of this pull request. It can succeed only once. Your work ends when the product, code, and change pages are all submitted.`,
            "The server rejects invalid HTML and lists every problem. Fix them all and submit the whole page again.",
        ].join(" "),
        parameters: {
            type: "object",
            properties: {
                body: {
                    type: "string",
                    description: `Inner body HTML with every tag closed. All visible text MUST be in ${language}. Code identifiers and file paths stay unchanged. Aim for at most ${name === "change" ? "20000 characters" : "10000 characters, or 18000 with a mock"}.`,
                },
            },
            required: ["body"],
        },
        execute: async ({ body }) => {
            if (typeof body !== "string" || !body.trim()) {
                throw new Error("body is missing. If your output was cut off, submit a shorter page.");
            }
            const problemSet = new Set<string>();
            if (body.length > BODY_MAX_CHARS) {
                problemSet.add(`The page has ${body.length} characters and the limit is ${BODY_MAX_CHARS}`);
            }

            let unclosedCount = 0;
            const mockStateList: (string | null)[] = [];
            new HTMLRewriter()
                .on("*", {
                    element(element) {
                        const tagName = element.tagName;
                        if (FORBIDDEN_TAG_SET.has(tagName)) problemSet.add(`<${tagName}> is not allowed`);
                        for (const [name, value] of element.attributes) {
                            if (
                                name.startsWith("on") ||
                                name === "src" ||
                                name === "srcset" ||
                                ((name === "href" || name === "xlink:href") && !value.startsWith("#"))
                            ) {
                                problemSet.add(`The ${name} attribute on <${tagName}> is not allowed`);
                            }
                        }
                        if (element.getAttribute("class")?.split(/\s+/).includes("mock")) {
                            mockStateList.push(element.getAttribute("data-state"));
                        }
                        if (!element.canHaveContent) return;
                        unclosedCount++;
                        element.onEndTag((end) => {
                            unclosedCount--;
                            if (end.name !== tagName)
                                problemSet.add(`<${tagName}> is not closed before </${end.name}>`);
                        });
                    },
                })
                .transform(body);
            // The parser drops a tag that is cut in the middle, so compare the last brackets too.
            if (unclosedCount > 0 || body.lastIndexOf("<") > body.lastIndexOf(">")) {
                problemSet.add("The page ends before every tag is closed. If your output was cut off, make it shorter");
            }

            if (mockStateList.some((state) => !["before", "after", "preview", "entry"].includes(state ?? ""))) {
                problemSet.add("Every mock needs a data-state of before, after, preview, or entry");
            }
            if (
                mockStateList.filter((state) => state === "before").length !==
                mockStateList.filter((state) => state === "after").length
            ) {
                problemSet.add(
                    "Every before mock needs an after mock and the reverse. Use preview only when the whole screen is new",
                );
            }

            if (problemSet.size > 0) throw new Error(`${[...problemSet].join(". ")}.`);
            await save(body);
            return { ok: true };
        },
    };
}
