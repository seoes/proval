import { assetPlugin } from "@proval/asset/plugin";
import tailwindcss from "@tailwindcss/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

const isDemoBuild = process.env.PUBLIC_DEMO === "true";

const version =
    process.env.PROVAL_VERSION ||
    (process.env.NODE_ENV === "production" ? (isDemoBuild ? "demo" : "unknown") : process.env.NODE_ENV || "unknown");

export default defineConfig({
    define: {
        "import.meta.env.PROVAL_DEMO_BUILD": JSON.stringify(isDemoBuild),
        __PROVAL_VERSION__: JSON.stringify(version),
    },
    plugins: [assetPlugin(), tailwindcss(), sveltekit()],
    // The object form keeps the browser Host header, which the API needs to build the SSO redirect URI.
    server: { port: 7902, proxy: { "/api": { target: "http://localhost:7900" } } },
});
