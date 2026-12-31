#!/usr/bin/env bun
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, statSync } from "node:fs";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import type { Competitor } from "../src/lib/alternative/competitorList";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fontDir = resolve(root, "../../packages/asset/font");
const outDir = resolve(root, "static");
const markSvgPath = resolve(root, "../../packages/asset/mark.svg");
const tokenCssPath = resolve(root, "../../packages/asset/token.css");

// Light theme values only, the dark block comes after `.dark`
const lightTokenCss = (await Bun.file(tokenCssPath).text()).split(".dark")[0];
function token(name: string): string {
    const value = lightTokenCss.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1];
    if (!value) {
        throw new Error(`Missing --${name} in ${tokenCssPath}`);
    }
    return value.trim();
}

const PRIMARY = token("primary");
const PRIMARY_TEXT = token("primary-text");
const PRIMARY_MUTED = token("primary-muted");
const PRIMARY_FOREGROUND = token("primary-foreground");
const INK = token("foreground");
const MUTED = token("muted-foreground");
const DIFF_ADD = token("diff-add");
const DIFF_ADD_FOREGROUND = token("diff-add-foreground");
const DIFF_REMOVE = token("diff-remove");
const DIFF_REMOVE_FOREGROUND = token("diff-remove-foreground");

const markSvg = await Bun.file(markSvgPath).text();
if (!markSvg.trim()) {
    throw new Error(`Missing mark at ${markSvgPath}`);
}
function pngSrc(svg: string, size: number): string {
    const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
    return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
}
// The lockup sits on a primary background, so it shows the white lighthouse without the square of the mark
const glyphSvg = markSvg.replace(/<rect width="512" height="512"[^>]*\/>/, "");
if (glyphSvg === markSvg) {
    throw new Error(`Mark background rect not found in ${markSvgPath}`);
}
const lockupSrc = pngSrc(glyphSvg, 112);
const avatarSrc = pngSrc(markSvg, 64);

type Card = {
    file: string;
    titleLineList: string[];
    sub: string;
};

type El = {
    type: string;
    props: Record<string, unknown>;
};

function el(type: string, props: Record<string, unknown> | null, ...childList: unknown[]): El {
    const flat = childList.flat(Infinity).filter((c) => c != null && c !== false);
    return {
        type,
        props: {
            ...(props ?? {}),
            children: flat.length <= 1 ? (flat[0] ?? undefined) : flat,
        },
    };
}

// Each competitor writes its own card data in src/lib/alternative/app/<slug>.ts and gets /og-<slug>.png
const appDir = resolve(root, "src/lib/alternative/app");
const appCardList: Card[] = [];
for (const fileName of new Bun.Glob("*.ts").scanSync(appDir)) {
    const app: Omit<Competitor, "slug"> = (await import(resolve(appDir, fileName))).default;
    appCardList.push({
        file: `og-${fileName.slice(0, -".ts".length)}.png`,
        titleLineList: ["Proval vs", app.name],
        sub: app.ogSubtitle,
    });
}

const cardList: Card[] = [
    {
        file: "og.png",
        titleLineList: ["AI code review", "on your infrastructure"],
        sub: "Bring your own model. GitLab, Forgejo, and GitHub. Open source.",
    },
    {
        file: "og-cli.png",
        titleLineList: ["Proval CLI", "in your terminal"],
        sub: "Install on Linux, macOS, or Windows. Manage reviews and models from your terminal.",
    },
    {
        file: "og-alternatives.png",
        titleLineList: ["AI code review", "alternatives"],
        sub: `Compare Proval with ${appCardList.length} AI code review tools.`,
    },
    ...appCardList,
];

type DiffLine = { oldNumber: string; newNumber: string; sign: " " | "+" | "-"; code: string };

// The PR introduces a timing unsafe compare, and Proval flags it the way formatReviewFindingCommentBody renders a finding
const diffLineList: DiffLine[] = [
    { oldNumber: "41", newNumber: "41", sign: " ", code: "  const session = await store.find(req);" },
    { oldNumber: "42", newNumber: "", sign: "-", code: "  if (!session) return null;" },
    { oldNumber: "", newNumber: "42", sign: "+", code: '  const token = readCookie(req, "sid");' },
    { oldNumber: "", newNumber: "43", sign: "+", code: "  if (token == session.token) {" },
];

const finding = {
    label: "[CRITICAL]",
    title: "Token compared in non constant time",
    body: "== returns on the first mismatched character, so response timing leaks how much of a guessed token is right.",
    suggestionLineList: [
        "const a = Buffer.from(token);",
        "const b = Buffer.from(session.token);",
        "if (a.length === b.length && timingSafeEqual(a, b)) {",
    ],
};

const BORDER = `${INK}14`;
const CODE_FONT = { fontFamily: "JetBrains Mono", fontSize: "14px" };

function diffRow(line: DiffLine): El {
    const background = line.sign === "+" ? DIFF_ADD : line.sign === "-" ? DIFF_REMOVE : "transparent";
    const signColor = line.sign === "+" ? DIFF_ADD_FOREGROUND : line.sign === "-" ? DIFF_REMOVE_FOREGROUND : MUTED;
    const gutter = { width: "36px", display: "flex", justifyContent: "flex-end", color: MUTED, opacity: 0.75 };
    return el(
        "div",
        {
            style: {
                display: "flex",
                flexDirection: "row",
                alignItems: "center",
                height: "30px",
                backgroundColor: background,
                borderLeft: `3px solid ${line.sign === " " ? "transparent" : signColor}`,
                color: INK,
                ...CODE_FONT,
            },
        },
        el("div", { style: gutter }, line.oldNumber),
        el("div", { style: gutter }, line.newNumber),
        el("div", { style: { width: "34px", display: "flex", justifyContent: "center", color: signColor } }, line.sign),
        el("div", { style: { whiteSpace: "pre" } }, line.code),
    );
}

const reviewComment = el(
    "div",
    {
        style: {
            display: "flex",
            flexDirection: "column",
            margin: "14px 18px 0",
            borderRadius: "12px",
            border: `1px solid ${BORDER}`,
        },
    },
    el(
        "div",
        {
            style: {
                display: "flex",
                flexDirection: "row",
                alignItems: "center",
                gap: "10px",
                padding: "12px 16px",
                borderBottom: `1px solid ${BORDER}`,
            },
        },
        el("img", {
            src: avatarSrc,
            width: 24,
            height: 24,
            style: { width: "24px", height: "24px", borderRadius: "7px" },
        }),
        el("div", { style: { fontSize: "15px", fontWeight: 600, color: INK } }, "Proval"),
        el("div", { style: { fontSize: "14px", fontWeight: 500, color: MUTED } }, "commented on lines +42 to +43"),
    ),
    el(
        "div",
        { style: { display: "flex", flexDirection: "column", padding: "14px 16px 16px" } },
        el(
            "div",
            { style: { display: "flex", flexDirection: "row", alignItems: "center", gap: "8px" } },
            el("div", {
                style: { width: "10px", height: "10px", borderRadius: "5px", backgroundColor: DIFF_REMOVE_FOREGROUND },
            }),
            el("div", { style: { ...CODE_FONT, fontSize: "13px", color: DIFF_REMOVE_FOREGROUND } }, finding.label),
            el("div", { style: { fontSize: "16px", fontWeight: 700, color: INK } }, finding.title),
        ),
        el(
            "div",
            { style: { marginTop: "8px", fontSize: "15px", lineHeight: 1.5, fontWeight: 500, color: MUTED } },
            finding.body,
        ),
        el(
            "div",
            {
                style: {
                    display: "flex",
                    marginTop: "12px",
                    padding: "10px 12px",
                    borderRadius: "8px",
                    backgroundColor: DIFF_ADD,
                    color: DIFF_ADD_FOREGROUND,
                    ...CODE_FONT,
                    fontSize: "12px",
                    lineHeight: 1.6,
                    flexDirection: "column",
                },
            },
            ...finding.suggestionLineList.map((line) => el("div", { style: { whiteSpace: "pre" } }, line)),
        ),
    ),
);

const reviewWindow = el(
    "div",
    {
        style: {
            position: "absolute",
            left: "632px",
            top: "84px",
            width: "520px",
            height: "620px",
            display: "flex",
            flexDirection: "column",
            backgroundColor: "#ffffff",
            borderRadius: "20px",
            boxShadow: `0 24px 48px ${INK}40`,
        },
    },
    el(
        "div",
        {
            style: {
                display: "flex",
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                height: "52px",
                padding: "0 20px",
                borderBottom: `1px solid ${BORDER}`,
            },
        },
        el(
            "div",
            { style: { display: "flex", flexDirection: "row", alignItems: "center", gap: "8px" } },
            ...[0, 1, 2].map(() =>
                el("div", { style: { width: "12px", height: "12px", borderRadius: "6px", backgroundColor: BORDER } }),
            ),
            el("div", { style: { marginLeft: "12px", color: INK, ...CODE_FONT } }, "src/auth/session.ts"),
        ),
        el(
            "div",
            { style: { display: "flex", flexDirection: "row", gap: "8px", ...CODE_FONT, fontSize: "13px" } },
            el("div", { style: { color: DIFF_ADD_FOREGROUND } }, "+2"),
            el("div", { style: { color: DIFF_REMOVE_FOREGROUND } }, "-1"),
        ),
    ),
    el("div", { style: { display: "flex", flexDirection: "column", paddingTop: "8px" } }, ...diffLineList.map(diffRow)),
    reviewComment,
);

function cardElement(card: Card): El {
    return el(
        "div",
        {
            style: {
                position: "relative",
                width: "1200px",
                height: "630px",
                display: "flex",
                overflow: "hidden",
                backgroundColor: PRIMARY,
                backgroundImage: `linear-gradient(150deg, ${PRIMARY} 45%, ${PRIMARY_TEXT} 100%)`,
                color: PRIMARY_FOREGROUND,
                fontFamily: "Wanted Sans",
            },
        },
        el("div", {
            style: {
                position: "absolute",
                left: "-200px",
                top: "-320px",
                width: "900px",
                height: "900px",
                borderRadius: "450px",
                backgroundImage: `radial-gradient(circle, ${PRIMARY_FOREGROUND}2e 0%, ${PRIMARY_FOREGROUND}00 65%)`,
            },
        }),
        el(
            "div",
            {
                style: {
                    position: "absolute",
                    left: "72px",
                    top: "68px",
                    bottom: "72px",
                    width: "520px",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                },
            },
            el(
                "div",
                { style: { display: "flex", flexDirection: "row", alignItems: "center", gap: "8px" } },
                el("img", {
                    src: lockupSrc,
                    width: 48,
                    height: 48,
                    style: { width: "48px", height: "48px" },
                }),
                el("div", { style: { fontSize: "30px", fontWeight: 700, letterSpacing: "-0.035em" } }, "Proval"),
            ),
            el(
                "div",
                { style: { display: "flex", flexDirection: "column" } },
                el(
                    "div",
                    {
                        style: {
                            display: "flex",
                            flexDirection: "column",
                            fontSize: "52px",
                            lineHeight: 1.0,
                            fontWeight: 700,
                            letterSpacing: "-0.04em",
                        },
                    },
                    ...card.titleLineList.map((line) => el("div", null, line)),
                ),
                el(
                    "div",
                    {
                        style: {
                            marginTop: "22px",
                            maxWidth: "470px",
                            fontSize: "22px",
                            lineHeight: 1.45,
                            fontWeight: 500,
                            letterSpacing: "-0.01em",
                            opacity: 0.82,
                        },
                    },
                    card.sub,
                ),
            ),
        ),
        reviewWindow,
    );
}

async function loadFont(fileName: string): Promise<ArrayBuffer> {
    const file = Bun.file(resolve(fontDir, fileName));
    if (!(await file.exists()) || file.size === 0) {
        throw new Error(`OG font missing or empty: ${resolve(fontDir, fileName)}`);
    }
    return file.arrayBuffer();
}

const fontList = [
    {
        name: "Wanted Sans",
        data: await loadFont("WantedSansStd-Medium.otf"),
        weight: 500 as const,
        style: "normal" as const,
    },
    {
        name: "Wanted Sans",
        data: await loadFont("WantedSansStd-SemiBold.otf"),
        weight: 600 as const,
        style: "normal" as const,
    },
    {
        name: "Wanted Sans",
        data: await loadFont("WantedSansStd-Bold.otf"),
        weight: 700 as const,
        style: "normal" as const,
    },
    {
        name: "JetBrains Mono",
        data: await loadFont("JetBrainsMono-Bold.ttf"),
        weight: 700 as const,
        style: "normal" as const,
    },
];

async function render(card: Card) {
    const out = resolve(outDir, card.file);
    const svg = await satori(cardElement(card) as never, { width: 1200, height: 630, fonts: fontList });
    const png = new Resvg(svg, { fitTo: { mode: "width", value: 1200 } }).render().asPng();
    await Bun.write(out, png);
    if (!existsSync(out) || statSync(out).size < 10_000) {
        throw new Error(`Missing or tiny PNG for ${card.file}`);
    }
    console.log(`ok ${card.file} (${statSync(out).size} bytes)`);
}

for (const card of cardList) {
    await render(card);
}
