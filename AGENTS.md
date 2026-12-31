# Development of Proval

This project is called Proval, Self-hosted code review agent.

Below are the direction of Proval. You must consider these descriptions for future compatibility when you write/modify the code for Proval.

## About Proval

Proval is a self hosted, privacy focused AI code review agent. It connects to your Git Provider (GitHub, GitLab, Forgejo) via webhooks, runs a lightweight agent loop with your own LLM, and posts reviews and replies on your infrastructure. It is not an IDE copilot replacement. It's like a team's tool for code review with 'set and forget' config.

### Capabilities

- **Pull request review**. On a meaningful PR or MR push (and when a draft becomes ready), Proval reviews the diff and posts findings, including optional inline comments on changed lines. Per repository you can choose off, first push only, or every push, and whether to ignore draft pull requests.
- **Issue comments**. On issue open, Proval can leave an initial comment after checking related issues and pull requests.
- **Threaded replies**. On PR and issue comments, Proval can reply according to repository policy (`all`, `mentioned_only`, or `off`).

### Characteristics

- **User friendly**. Proval is designed to be UX-first. It's most important to be user friendly.
- **Super simple use**. Deploy must be easy with simple docker-compose.yml. Integration must be simple with webhook and provider API. Configuration must be crystal clear.
- **Bring your own model**. Connect any OpenAI compatible Chat Completions endpoint such as OpenAI, OpenRouter, Ollama, llama.cpp, or internal gateways. Anthropic is also supported. Point at a base URL and API key. You are not locked to a single vendor.
- **Multi Git Provider**. Works with Git Providers (GitHub, GitLab, Forgejo). Gitea and Codeberg fit through Forgejo compatible APIs. Integration uses webhooks and the provider API with an access token or a GitHub App.
- **Self hosted and container friendly**. Proval is open source. It runs on your network with a Docker image and keeps code and review context under your control.
- **Lightweight agent loop**. Reviews run through a small in house agent pipeline rather than a heavy external agent framework.

### Target users

Proval fits teams and operators that match most of the below.

- Teams on GitLab, Forgejo, or GitHub who want one self hosted review agent across those Git Providers
- Teams that want less of their code and review context sent to an external review SaaS
- Teams or homelab operators that already run local or internal LLM endpoints such as Ollama or llama.cpp
- Teams that dislike seat based AI pricing and prefer bringing their own model and API key
- Teams that want set and forget pull request review, issue comments, and threaded replies driven by repository webhooks

Proval is a weaker fit for people like the below.

- People who only want a managed SaaS and do not want to run or maintain a container
- Teams already happy with GitHub plus a hosted AI review or IDE agent and with no privacy or cost control need
- Teams with no interest in self hosted models or keeping review traffic on their own network

### Agent Workflow

A webhook event leads to repository settings, then the Git Provider API, then an LLM agent with tools, then review comments or replies logged as activity.

#### Pull Request Review

Webhook events for open, push updates, and ready for review can start a review based on `reviewOnPullRequestPush`. Reopening a pull request only queues a review when the current head has not been reviewed yet. Pushes while the pull request is closed are ignored until it is open again. The plan agent groups changed files. Specialist sub agents run in parallel. The writing agent posts a summary and optional inline comments through the Git Provider. Follow up reviews reuse the full PR context and prompt the writing agent to avoid repeating prior Proval findings.

#### Issue Comment

When an issue opens and the setting is enabled, a single agent gathers context from related issues and PRs and posts an opening comment.

#### Reply

When a user comments on a PR or issue, a reply agent reads thread context and responds per repository reply policy. It skips the bot's own comments.

## Development

### Project Structure

This project is Monorepo architecture using Bun workspace.

```
.
├── apps/
   ├── api/
   ├── cli/
   ├── client/
   ├── web/
├── packages/
   ├── asset/
   ├── config/
   ├── db/
   ├── types/
├── .env
├── .env.example
├── bun.lock
├── package.json
├── Dockerfile
├── README.md
...
```

#### App

##### client

apps/client/ is a web dashboard for Proval. It's built with Sveltekit. It's called client, frontend or dashboard. It uses 7902 port for development. while deployment, it's built as static site and served by api(7900) server.

##### cli

apps/cli/ is a command line client for a Proval instance. It is built with Bun and TypeScript. The version comes from `apps/cli/package.json`, and the release installers live in `apps/web/static/cli/`.

##### cli release

1. Update the version in `apps/cli/package.json`.
2. Run `bun install` to update `bun.lock`, commit `apps/cli/package.json` and `bun.lock` together, and run `bun run --filter cli test`.
3. Merge the change to `main` and mirror the commit to GitHub `main`.
4. Tag that commit `cli-X.Y.Z` and push the tag.

The tag runs `cli-build.yml` on the four supported runners. `cli-release.yml` publishes the four archives and `SHA256SUMS` and updates `cli-latest/latest.txt`. Use `cli-<version>` tags only. Do not use `cli-v` tags. App Docker releases ignore `cli-*` tags.

##### api

apps/api/ is a API server for Proval. It's built with Bun. It's called api, backend or server. It has 2 ports. 7900 for API and 7901 for Webhook receive from Git Provider.

##### web

apps/web/ is a web application for Proval. It's built with Bun. It's called landing page, website. It uses 7903 port for development. It's deployed by Cloudflare Pages through GitHub Actions.

Before adding or editing an alternatives page (`/alternatives`), read `apps/web/src/lib/alternative/AGENTS.md` in full. It holds the data format, research rules, Proval facts and checklist for those pages.

##### web OG images

Open Graph images for the landing site are generated into `apps/web/static/` (`og.png`, `og-alternatives.png`, and `og-<slug>.png` for each alternatives page). Size is always `1200x630`. PNG files are gitignored and created at build time.

**Design direction**

- Colors come only from `packages/asset/token.css`. `render-og.ts` reads that file, so never hardcode a color.
- Primary background (`--primary` into `--primary-text`) with one soft white glow at the top left. White text.
- Left column holds the brand lockup (the white lighthouse from `mark.svg` without its square, plus the Proval name), a two line Wanted Sans title and a short subtitle.
- Right side shows one white product window bleeding off the bottom edge. It holds a git style diff (`--diff-*` tokens for red and green) and a Proval inline comment shaped like `formatReviewFindingCommentBody` output (severity label, title, prose body, code suggestion).
- Do not add eyebrows, chip/pill buttons, `proval.app` URL text, glassmorphism, diagonal slash panels, or grid textures.
- satori and resvg crash on large `boxShadow` blur values on big elements. Keep blur around 48px or less.

**Workflow**

1. Edit card copy and layout in `apps/web/scripts/render-og.ts`.
2. Fonts live in `packages/asset/font/` (Wanted Sans OTF + JetBrains Mono TTF).
3. Generate PNGs only (debug / preview) from `apps/web`:

```bash
bun run build:og
```

4. Full site build runs `build:og` then Vite, so Cloudflare Pages and `bun run build` always include fresh OG images:

```bash
bun run build
```

5. Confirm each PNG under `apps/web/static/` is `1200x630` and matches the design rules above.
6. Wire page specific images through `SeoHead` (`ogImagePath`). Competitor pages use `/og-<slug>.png` automatically.

When adding a new alternatives page, add `apps/web/src/lib/alternative/app/<slug>.ts` with `ogSubtitle`. `render-og.ts` reads every file there and renders its card. Do not commit the PNG.

#### Package

##### asset

packages/asset is the source of truth for Proval design. Design rules live here and every app or build script references these files instead of copying values.

- `token.css` defines colors (light and dark), font roles (`--font-display`, `--font-code`) and the radius scale. client and web import it in their `layout.css`.
- `font.css` declares web fonts from `font/`. client and web import it in their `layout.css`, and Vite bundles the files at build time. TTF files in `font/` are for OG rendering.
- `mark.svg` is the logo. Its background hex must equal `--primary`, and icon generation fails otherwise. Favicons and app icons are generated from it on every Vite build start by `plugin.ts` and are never committed.

When a brand color, radius, font or logo changes, edit only these files.

##### db

packages/db owns tables, the database connection, migrations and drizzle. It exports row types next to each table (`typeof repositoryTable.$inferSelect`). Only api uses this package. api imports drizzle through `@proval/db` and never depends on drizzle directly. `@proval/db/schema` is the side effect free entry for tables and types.

##### types

packages/types holds the API contract shared by api and client. It contains `*Response` and `*Input` types, domain enum types and client safe constants. It builds them from db row types with `import type` and never exports row types. client imports only this package. api uses `*Response` and `*Input` only at the communication boundary (request body, response, `toResponse`).

### Rules

- Do not use emdash, semicolon, colon or hyphen while writing something. especially in English.
- Do not use plural nouns for directory, file, function, variable name. Use -List suffix instead, or use singular nouns.
- Bun, Sveltekit and SQLite is mainly used for development.
- Lightweight and simple architecture/code is preferred.
    - Don't create additional files or export/import functions for same functionality all the time. It has more maintenance cost sometimes. But if the code is used very widely in project, You can judge to create function and export/import it.
    - Avoid unnecessary dependencies. prefer lightweight dependency. But if you can implement it more lightweight, That's better so do it.
    - Creating new package(packages/) is allowed if it's necessary.
- English is the main language on this project.

### Core Features

- Pull Request Review
- Pull Request Approval/Rejection
- Issue Management
- Reply
