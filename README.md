# Signet

An enterprise-focused, self-hosted LLM code review agent. Connect it to your Git host, ground reviews in your company's internal knowledge base, bring your own model, and review pull requests and issues on your own infrastructure.

[Releases](https://github.com/MVoikolesco/Signet/releases) | [Container Image (GHCR)](https://github.com/MVoikolesco/Signet/pkgs/container/signet) | [Notice](NOTICE.md) | [License (AGPL-3.0)](LICENSE)

> **Signet** is a modified fork of [Proval](https://github.com/seoes/proval), licensed under the [GNU Affero General Public License v3.0](LICENSE). See [NOTICE.md](NOTICE.md) for attribution and change history.

## Why Signet

- **Enterprise-ready & self-hosted** — Run inside your private network or Docker host without sending review context to external SaaS tools.
- **Company Knowledge Base** — Index Obsidian/Markdown wikis from one central repository, multiple project repositories, or local folders using SQLite FTS5. Pull request reviews pre-fetch related notes and follow wikilinks/backlinks to verify cross-service contracts, tokens, endpoints, and trust boundaries.
- **Bring your own LLM** — Connect OpenAI-compatible Chat Completions/Responses APIs, Anthropic Messages API, OpenRouter, Ollama, llama.cpp, Gemini OpenAI-compatible endpoints, or internal LLM gateways.
- **GitLab, Forgejo / Gitea, and GitHub** — Works across Git providers with webhooks and provider APIs.
- **Centralized governance** — Manage global default language, instance-wide custom instructions, and bulk repository overrides from one place.

## Features

- **Pull request review** — Multi-agent pipeline (plan, parallel specialist sub-agents, writing agent) with inline single-line and multi-line comments, local dependency/config discovery, and cross-service knowledge checks.
- **Company Knowledge Base** — Incremental sync via schedule or push webhooks, multi-repo bulk import, multi-select include path presets (`obsidian/`, `docs/`, `wiki/`), full-text search preview, and per-repository source selection.
- **Global Review Defaults** — Configure a default review language (e.g., `Portuguese (Brazil)`) and instance-level custom instructions once; internal agent reasoning runs concisely in English while published comments are translated to the target language.
- **Inline Bulk Edit** — Select multiple repositories directly from the `/repository` list with a floating action bar and a tabbed modal (`Model`, `Language & Prompt`, `PR & Reply`, `Knowledge`) that only overrides checked fields.
- **Manual Review Rerun** — Re-trigger a pull request review directly from the dashboard activity page even without a new push or webhook callback.
- **Issue comments & threaded replies** — Optional initial issue comments and configurable reply policies (`all`, `mentioned_only`, `off`).
- **Activity tracking** — Full logs and token usage per activity to monitor model cost and latency.

## Quick Start

Pre-built multi-arch (`linux/amd64`, `linux/arm64`) images are published on GitHub Container Registry:

- **Package page:** https://github.com/MVoikolesco/Signet/pkgs/container/signet
- **Latest image:** `ghcr.io/mvoikolesco/signet:latest`
- **Pinned versions:** `ghcr.io/mvoikolesco/signet:v0.1.0` (see [Releases](https://github.com/MVoikolesco/Signet/releases))

### Docker Compose (Recommended)

```yaml
services:
    signet:
        image: ghcr.io/mvoikolesco/signet:latest # or pin a release tag like :v0.1.0
        container_name: signet
        ports:
            - "7900:7900"
            - "7901:7901"
        volumes:
            - ./data:/data
        environment:
            - DB_FILE_NAME=/data/app.db
            - ENCRYPTION_KEY=[Encryption Key]
```

Generate `ENCRYPTION_KEY` with:

```bash
openssl rand -base64 32
```

Start the service:

```bash
docker compose up -d
```

SQLite runs in WAL mode (`app.db-wal` and `app.db-shm` live next to `app.db`), so always mount the full `/data` directory and stop the container before backing it up. When serving the dashboard over HTTPS, set `COOKIE_SECURE=true`.

### Docker Run

```bash
docker pull ghcr.io/mvoikolesco/signet:latest

docker run -d \
  --name signet \
  -p 7900:7900 \
  -p 7901:7901 \
  -v signet-data:/data \
  -e DB_FILE_NAME=/data/app.db \
  -e ENCRYPTION_KEY=[Encryption Key] \
  ghcr.io/mvoikolesco/signet:latest
```

### Upgrading from Proval

Signet is drop-in compatible with existing Proval volumes (`/data/app.db`), ports (`7900` / `7901`), environment variables (`ENCRYPTION_KEY`, `DB_FILE_NAME`), and sessions:

1. Stop the running container and back up `./data/` (including `app.db`, `app.db-wal`, and `app.db-shm`).
2. Replace `image: ghcr.io/seoes/proval:...` with `image: ghcr.io/mvoikolesco/signet:latest` (or a pinned tag like `:v0.1.0`).
3. Start the container with `docker compose up -d`. Database migrations run automatically on startup.

### Build from Source

```bash
git clone https://github.com/MVoikolesco/Signet.git signet
cd signet
docker build -t signet:local .
```

## How It Works

```text
Webhook event / Manual rerun
  -> Repository + instance settings
  -> Git provider API + Company Knowledge Base (FTS5)
  -> Multi-agent review pipeline
       Plan agent (groups changed files)
       Specialist sub-agents (parallel code + knowledge verification)
       Writing agent (summary + inline comments in target language)
  -> Git provider comments + activity logs
```

## Built With

- Bun
- Hono
- SvelteKit
- SQLite (Drizzle ORM + FTS5)

## Development

```bash
git clone https://github.com/MVoikolesco/Signet.git signet
cd signet
bun install
cp .env.example .env
# fill in your env vars
bun dev
```

## Roadmap

- **Role-Based Access Control (RBAC) & Permissions** — Granular permissions per user, team, repository, and knowledge source.
- **SSO / Identity Provider integration** — Enterprise authentication flows (OIDC / SAML).
- **Audit trail** — Persistent record of administrative and policy changes.
- **Enhanced review policies** — Configurable approval gates, rate limits, and per-team review rules.

## Attribution & License

Signet is a derivative work of [Proval](https://github.com/seoes/proval).  
Licensed under the **[GNU Affero General Public License v3.0](LICENSE)**. See [NOTICE.md](NOTICE.md) for modification details.
