import { brandIconPlugin } from "../../packages/asset/plugin";
import tailwindcss from "@tailwindcss/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

export default defineConfig({
    plugins: [brandIconPlugin(), tailwindcss(), sveltekit()],
    server: { port: 7903 },
});
