export const GITHUB_URL = "https://github.com/seoes/proval";

export const DEMO_URL = "https://demo.proval.app";

export const SITE_URL = "https://proval.app";

export const SITE_NAME = "Proval";

export const DEFAULT_OG_IMAGE_PATH = "/og.png";

export const SITE_DESCRIPTION =
    "Self-hosted, privacy-first AI code review for GitLab, Forgejo, and GitHub. Bring your own model with Ollama, llama.cpp, or any OpenAI-compatible API.";

export const CLI_DOCS_URL = `${SITE_URL}/docs/cli`;

export const CLI_INSTALL_SH_URL = `${SITE_URL}/cli/install.sh`;

export const CLI_INSTALL_PS1_URL = `${SITE_URL}/cli/install.ps1`;

export const CLI_RELEASES_URL = `${GITHUB_URL}/releases`;

export const CLI_VERSION_EXAMPLE = "0.1.0";

export const CLI_INSTALL_COMMAND_UNIX = `curl -fsSL ${CLI_INSTALL_SH_URL} | bash`;

export const CLI_INSTALL_COMMAND_WINDOWS = `irm ${CLI_INSTALL_PS1_URL} | iex`;

export const CLI_PINNED_INSTALL_COMMAND_UNIX = `curl -fsSL ${CLI_INSTALL_SH_URL} | PROVAL_CLI_VERSION=${CLI_VERSION_EXAMPLE} bash`;

export const CLI_PINNED_INSTALL_COMMAND_WINDOWS = `$env:PROVAL_CLI_VERSION = "${CLI_VERSION_EXAMPLE}"\nirm ${CLI_INSTALL_PS1_URL} | iex`;

export const BENEFITS = [
    {
        title: "Stays on your network",
        body: "Reviews and repo context go to the LLM endpoint you configure, not a third-party review SaaS.",
    },
    {
        title: "Bring your own model",
        body: "Use an OpenAI-compatible endpoint, including local or on-prem model servers that your team already operates.",
    },
    {
        title: "GitLab, Forgejo, GitHub",
        body: "Built for teams that do not live entirely inside GitHub, with predictable webhook-driven automation.",
    },
    {
        title: "Set it and forget it",
        body: "Hook up webhooks once. Proval reviews merge requests and replies in threads when your policy allows.",
    },
] as const;
