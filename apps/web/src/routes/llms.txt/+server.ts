import { COMPETITOR_LIST } from "$lib/alternative/competitorList";
import { SITE_URL } from "$lib/constants";

export const prerender = true;

export function GET() {
    const body = `# Proval

> Self-hosted, privacy-first AI code review agent for GitLab, Forgejo, and GitHub.

Proval connects to your Git provider via webhooks, runs a lightweight agent loop with your own LLM, and posts reviews and replies on your infrastructure. It is not an IDE copilot. It is a team review tool with set and forget configuration.

## Key facts

- Open source and self-hosted (Docker Compose)
- Bring your own model (OpenAI-compatible APIs, Anthropic, Ollama, llama.cpp)
- GitHub, GitLab, and Forgejo (Gitea and Codeberg via Forgejo-compatible APIs)
- Pull request review, inline comments, issue comments, and threaded replies
- No seat based pricing for the core product
- Command line interface for Linux, macOS, and Windows

## Primary links

- Home: ${SITE_URL}/
- Docs: ${SITE_URL}/docs
- CLI: ${SITE_URL}/cli
- Quick start: ${SITE_URL}/docs/quick-start
- Alternatives: ${SITE_URL}/alternatives
- Demo: https://demo.proval.app
- GitHub: https://github.com/seoes/proval
- Sitemap: ${SITE_URL}/sitemap.xml

## Alternative comparison pages

${COMPETITOR_LIST.map((item) => `- ${item.name}: ${SITE_URL}/alternatives/${item.slug}`).join("\n")}

## Docs

- GitLab: ${SITE_URL}/docs/gitlab
- Forgejo: ${SITE_URL}/docs/forgejo
- GitHub: ${SITE_URL}/docs/github
- Set LLM: ${SITE_URL}/docs/set-llm
- llama.cpp: ${SITE_URL}/docs/llama-cpp
- OpenRouter: ${SITE_URL}/docs/openrouter
- Single sign-on: ${SITE_URL}/docs/sso
- CLI: ${SITE_URL}/docs/cli
`;

    return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
