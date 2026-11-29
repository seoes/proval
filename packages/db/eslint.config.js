import { createNodeConfig } from "@proval/config/eslint/node";

export default createNodeConfig({
    ignores: ["src/migration/**"],
    tsconfigRootDir: import.meta.dirname,
});
