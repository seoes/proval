import { assetPlugin } from "@proval/asset/plugin";
import tailwindcss from "@tailwindcss/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

export default defineConfig({
    plugins: [assetPlugin(), tailwindcss(), sveltekit()],
    server: { port: 7903 },
});
