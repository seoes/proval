import { spawnSync } from "node:child_process";
import { cpSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const assetRoot = resolve(fileURLToPath(new URL(".", import.meta.url)));
const iconDir = resolve(assetRoot, "icon");
const generateScript = resolve(assetRoot, "scripts/generate.ts");

export function assetPlugin() {
    let staticDir = resolve(process.cwd(), "static");
    return {
        name: "proval-asset",
        // SvelteKit limits dev server file access, so allow font files served from this package
        config() {
            return { server: { fs: { allow: [assetRoot] } } };
        },
        configResolved(config: { root: string }) {
            staticDir = resolve(config.root, "static");
        },
        buildStart() {
            // Always regenerate so icons never go stale after mark.svg changes
            const result = spawnSync("bun", [generateScript], {
                cwd: assetRoot,
                stdio: "inherit",
            });
            if (result.status !== 0) {
                throw new Error("Failed to generate icons from mark.svg");
            }
            cpSync(iconDir, staticDir, { recursive: true });
        },
    };
}
