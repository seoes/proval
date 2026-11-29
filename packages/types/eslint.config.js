import { createNodeConfig } from "@proval/config/eslint/node";

export default createNodeConfig({
    tsconfigRootDir: import.meta.dirname,
});
