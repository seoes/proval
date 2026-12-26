import { describe, expect, it } from "bun:test";
import { submitArtifactTool } from "./submit-artifact.js";

describe("submitArtifactTool", () => {
    const savedList: string[] = [];
    const tool = submitArtifactTool("English", async (body) => {
        savedList.push(body);
    });

    it.each([
        '<h1>Title</h1><div class="flow"><div class="box">A<br>B</div></div>',
        '<svg viewBox="0 0 9 9"><defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs><rect fill="url(#g)"/><use href="#g"/></svg>',
        '<details><summary>More</summary><p style="color: red">1 &lt; 2</p></details>',
    ])("saves valid HTML %p", async (body) => {
        expect(await tool.execute({ body })).toEqual({ ok: true });
        expect(savedList.at(-1)).toBe(body);
    });

    it.each([
        [undefined, "body is missing"],
        ["<p>x</p>".repeat(4000), "limit is 24000"],
        ["<SCRIPT>1</SCRIPT>", "<script> is not allowed"],
        ['<p onclick="x()">a</p>', "onclick"],
        ['<svg><use href="https://example.com/a.svg"/></svg>', "href"],
        ["<div><p>a</div>", "<p> is not closed before </div>"],
        ["<ul><li>a<li>b</ul>", "<li> is not closed"],
        ["<div><p>a</p>", "ends before every tag is closed"],
        ['<p>a</p><div class="bo', "ends before every tag is closed"],
        ["<div><p>a</p></di", "ends before every tag is closed"],
    ])("rejects %p", async (body, message) => {
        const count = savedList.length;
        await expect(tool.execute({ body })).rejects.toThrow(message);
        expect(savedList.length).toBe(count);
    });

    it("reports every problem at once", async () => {
        await expect(tool.execute({ body: '<img src="a.png"><a href="b">c</a>' })).rejects.toThrow(
            /<img>.*src.*<a>.*href/,
        );
    });
});
