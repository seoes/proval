---
title: "CLI"
description: "Install the Proval CLI and manage repositories, activity, model providers, access, and settings from a terminal."
order: 10
---

The Proval CLI is a single binary for Linux, macOS, and Windows. It calls the Proval API with an API token and supports table, JSON, and agent output.

## Supported platforms

- Linux x64 and arm64 on glibc
- macOS on Apple Silicon
- Windows x64

Linux musl, Intel Macs, and Windows ARM64 are not supported. WSL uses the Linux build. Git Bash on Windows prints the PowerShell install command. The release archives contain `proval` or `proval.exe` at the top level together with `LICENSE`.

## Install

Linux and macOS

```bash
curl -fsSL https://proval.app/cli/install.sh | bash
```

Windows PowerShell

```powershell
irm https://proval.app/cli/install.ps1 | iex
```

The installers download the release archive and `SHA256SUMS` from GitHub Releases, verify the checksum, run the new binary with `--version`, and replace an existing binary atomically. They do not call `sudo`, do not read stdin, and do not edit shell startup files. A failed install leaves the existing binary in place.

`SHA256SUMS` catches a truncated download or a mismatched asset. It does not protect you if the GitHub account or the release itself is compromised.

The installer uses `https://github.com/seoes/proval/releases/download` by default. Set `PROVAL_CLI_BASE_URL` to use another release base URL. HTTPS is required except for `http://127.0.0.1` and `http://localhost`.

## Pin a version

Pass `PROVAL_CLI_VERSION` to `bash` after the pipe. Setting it before `curl` only affects `curl` and does not reach the installer.

```bash
curl -fsSL https://proval.app/cli/install.sh | PROVAL_CLI_VERSION=0.1.0 bash
```

On Windows set the variable before running the script.

```powershell
$env:PROVAL_CLI_VERSION = "0.1.0"
irm https://proval.app/cli/install.ps1 | iex
```

Versions use `X.Y.Z` without a `cli-` prefix. Without `PROVAL_CLI_VERSION`, the installer reads `cli-latest/latest.txt` and retries up to three times while the pointer is being replaced.

## PATH and install location

The installer chooses the install directory in this order.

1. `PROVAL_INSTALL_DIR`
2. `XDG_BIN_HOME`
3. `~/.local/bin`

Windows defaults to `%LOCALAPPDATA%\Programs\proval`. The Windows installer does not modify user PATH. It prints a PowerShell command that adds the install directory to your user PATH. On Linux and macOS, when the install directory is not in PATH, the installer prints an `export PATH=...` line and leaves shell startup files alone.

Example for `~/.local/bin`

```bash
export PATH="$HOME/.local/bin:$PATH"
```

## Tokens and scopes

Create API tokens in the Proval dashboard under **Settings**. A token is shown once. Token management routes are not available to token auth, so a token cannot list, create, or revoke tokens. `proval token` prints this guidance.

Write scopes do not include read scopes. A command that reads a resource before writing it needs both scopes. A token can hold several scopes.

- `repository:read` for `repo list`, `repo show`, `repo bot`, `repo enable`, `repo disable`, `repo set`, `repo delete`, `repo refresh-path`, `repo webhook-secret`, `repo webhook-signing-token`, `review trigger`, and `activity list` or `activity summary` with `--repo <path>`
- `repository:write` for `repo add`, `repo enable`, `repo disable`, `repo set`, `repo delete`, `repo refresh-path`, `repo webhook-secret`, and `repo webhook-signing-token`
- `activity:read` for `activity list`, `activity summary`, `activity show`, `activity status`, `activity artifact`, `activity log`, and `activity cancel`
- `activity:write` for `activity cancel` and `activity retry`
- `model:read` for `model list`, `model show`, `model available`, and `model catalog`
- `model:write` for `model add`, `model set`, `model api-key`, `model verify`, `model check`, `model reset-limit`, and `model delete`
- `access:read` for `access list`, `access show`, `access repository`, `repo add`, `access set`, `access auto-create enable`, and `access auto-create disable`
- `access:write` for `access add`, `access test`, `access check`, `access token`, `access set`, `access auto-create enable`, `access auto-create disable`, and `access delete`
- `settings:read` for `settings get`, `settings prompt get`, and `settings set`
- `settings:write` for `settings set`, `settings prompt set`, and `settings prompt clear`

`repo add` needs both `access:read` and `repository:write`. `settings set` needs both `settings:read` and `settings:write`.

`auth login` and `auth whoami` call `/api/auth/me`, which is available without a scope. `auth status` calls it only when credentials are present, and `auth logout` does not call the API.

## Login and environment variables

```bash
proval auth login --url https://proval.example --token <token>
```

`auth login` verifies the token against `/api/auth/me` and stores it in `~/.config/proval/config.json` with file mode `0600`. When `XDG_CONFIG_HOME` is set, the file lives at `$XDG_CONFIG_HOME/proval/config.json`. `auth status` prints the configured URL, masked token, and credential source. `auth logout` removes the stored file. `auth whoami` prints the `/api/auth/me` response, including `user: null` when no user is attached.

Environment variables take priority over the config file when both are set.

```bash
export PROVAL_API_URL=https://proval.example
export PROVAL_API_TOKEN=<token>
```

Both variables are required together. A URL from one source is never mixed with a token from another source. `auth login --token` remains available for existing scripts. New commands that accept secrets use the flags described in [Secret input](#secret-input-and-confirmation).

## Commands

### Version and authentication

- `proval --version`, `proval -v`, or `proval version` prints `proval 0.1.0` in table mode, or a JSON object with `--json` and `--agent`
- `proval auth login --url <instance> --token <token>` verifies and saves credentials
- `proval auth status` prints authentication and reachability state
- `proval auth logout` removes the stored config file
- `proval auth whoami` prints the `/api/auth/me` response
- `proval token` explains that token management is available only in the dashboard

Version output works without credentials, a config file, or network access.

### Repositories

- `proval repo list [--match <text>]` requires `repository:read`
- `proval repo show <repo>` requires `repository:read`
- `proval repo add --access <id> --repository <id|fullName> --model-provider <id> --model-name <name> (--secret-stdin|--secret-file <path>) [--signing-token]` requires `access:read` and `repository:write`
- `proval repo enable <repo>` requires `repository:read` and `repository:write`
- `proval repo disable <repo>` requires `repository:read` and `repository:write`
- `proval repo set <repo> <field> <value>` requires `repository:read` and `repository:write`
- `proval repo delete <repo> --yes` requires `repository:read` and `repository:write`
- `proval repo refresh-path <repo>` requires `repository:read` and `repository:write`
- `proval repo webhook-secret <repo> (--secret-stdin|--secret-file <path>)` requires `repository:read` and `repository:write`
- `proval repo webhook-signing-token <repo> (--secret-stdin|--secret-file <path>)` requires `repository:read` and `repository:write`
- `proval repo bot <repo>` requires `repository:read`

A repository may be given as a numeric Proval id or as its path.

`repo add` reads the access and repository metadata from the API, rejects an already connected repository, and sends only the repository identity and webhook credential. After success it prints the docs link for [GitLab](/docs/gitlab) or [Forgejo](/docs/forgejo) to stderr so you can register the webhook on the Git host. `--signing-token` is available only for GitLab.

`repo set` sends only the changed field. Sending a whole repository would cause Proval to mint a new GitLab project access token.

- Boolean fields accept `true`, `false`, `yes`, `no`, `on`, and `off`
- `maxRetries` accepts `1`, `2`, or `3`
- `prReviewOnPush` accepts `off`, `on_first_push`, or `on_every_push`
- `prReviewOnClose` accepts `continue`, `continue_if_started`, or `cancel`
- `prAllowedTargetBranchList` is comma separated and an empty string becomes `[]`
- `modelProviderId` is a positive integer
- `reasoningEffort` is a string and an empty string becomes `null`
- `prMinAccessLevel` and `issueMinAccessLevel` are whole numbers
- `modelName`, `language`, and `userPrompt` are strings

Other repository boolean fields are `prEnabled`, `prReviewOnTrigger`, `prReviewOnReviewer`, `prInlineReview`, `prIgnoreDraft`, `prApprovalEnabled`, `prReplyEnabled`, `prMentionOnly`, `issueEnabled`, `issueCommentOnOpenEnabled`, `issueLabelOnOpenEnabled`, `issueReplyEnabled`, `issueMentionOnly`, `autoRetry`, `prTriageEnabled`, and `prArtifactEnabled`.

### Reviews

- `proval review trigger <repo> <iid> [--force]` starts a review when the instance exposes the review endpoint and requires `repository:read` for repository lookup

Review trigger requires a dedicated API route from issue #67. The POST route has no scope rule yet, so a token cannot call it. On instances without that route the CLI reports that the trigger is unavailable.

### Activity

- `proval activity list [--status <list>] [--type <list>] [--repo <id|path>] [--from <YYYY-MM-DD>] [--to <YYYY-MM-DD>] [--page <n>] [--limit <n>]` requires `activity:read`. With `--repo <path>` it also requires `repository:read`.
- `proval activity summary [--range <24h|7d|30d|mtd|year>] [--repo <id|path>]` requires `activity:read`. With `--repo <path>` it also requires `repository:read`.
- `proval activity show <id>` requires `activity:read`
- `proval activity status <id>` requires `activity:read`
- `proval activity artifact <id> [--name <name>]` requires `activity:read`
- `proval activity log <id> [--follow]` requires `activity:read`
- `proval activity cancel <id> [--yes]` requires `activity:read` and `activity:write`
- `proval activity retry <id> [--model-provider <id> --model-name <name> [--reasoning-effort <value>]] [--delete-comment --yes]` requires `activity:write`

Activity status values are `queued`, `started`, `completed`, `failed`, and `canceled`. Activity type values are `pr_review`, `pr_reply`, `issue_open`, and `issue_reply`. Status and type filters accept comma separated lists and reject unknown values before the request. `--from` and `--to` use `YYYY-MM-DD`. Page and limit must be positive integers. The list limit defaults to `20`.

`activity summary` prints the range and stats in table mode. JSON and agent modes print the full response.

`activity artifact` lists `id`, `name`, and `createdAt` in table mode. With `--name`, table mode prints the HTML body and JSON or agent mode prints the artifact object. A missing artifact name is a usage error.

`activity log --follow` polls `/activity/<id>/log?from=<index>` every 2 seconds and advances the index by the number of returned entries. Table and agent modes print one JSON entry per line. `--follow` cannot be combined with `--json`. The command stops after printing the final entries when the status is no longer `queued` or `started`.

`activity cancel` asks for `--yes` when the activity is still running because cancellation discards spent tokens.

`activity retry` requires `--model-provider` and `--model-name` together. When the model override is present, an omitted `--reasoning-effort` sends `null`. `--delete-comment` deletes posted comments before the retry starts and requires `--yes`.

### Model providers

- `proval model list` requires `model:read`
- `proval model show <id>` requires `model:read`
- `proval model available <id>` requires `model:read`
- `proval model catalog <modelId>` requires `model:read`
- `proval model add --provider <openai|openai_responses|anthropic> --label <text> --base-url <url> (--secret-stdin|--secret-file <path>)` requires `model:write`
- `proval model set <id> <field> <value>` requires `model:write`
- `proval model api-key <id> (--secret-stdin|--secret-file <path>)` requires `model:write`
- `proval model verify <id> --model-name <name>` requires `model:write`
- `proval model check --provider <openai|openai_responses|anthropic> --base-url <url> --model-name <name> (--secret-stdin|--secret-file <path>)` requires `model:write`
- `proval model reset-limit <id>` requires `model:write`
- `proval model delete <id> --yes` requires `model:write`

`model available` prints an empty list and writes the reason to stderr when the provider reports `source` as `unavailable`.

`model set` accepts `provider`, `label`, `baseUrl`, `timeoutSecond`, `requestConcurrency`, `activityConcurrency`, `reviewUnitCap`, `earlyLimitFiveHourPercent`, `earlyLimitWeeklyPercent`, and `earlyLimitMonthlyPercent`. `timeoutSecond` ranges from 10 to 7200. Concurrency, cap, and percent fields accept `none` to send `null`. Percent values range from 1 to 100.

`model check` tests an unsaved configuration. `model verify` tests a saved model provider with the given model name. `model reset-limit` clears the stored rate limit state. `model delete` requires `--yes`.

### Access

- `proval access list [--provider <gitlab|forgejo>]` requires `access:read`
- `proval access show <id>` requires `access:read`
- `proval access repository <id>` requires `access:read`
- `proval access add --provider <gitlab|forgejo> --name <name> --base-url <url> (--secret-stdin|--secret-file <path>)` requires `access:write`
- `proval access test <id>` requires `access:write`
- `proval access check --provider <gitlab|forgejo> --base-url <url> (--secret-stdin|--secret-file <path>)` requires `access:write`
- `proval access token <id> (--secret-stdin|--secret-file <path>)` requires `access:write`
- `proval access set <id> <name|baseUrl> <value>` requires `access:read` and `access:write`
- `proval access auto-create enable <id> (--config <json>|--config-file <path>)` requires `access:read` and `access:write`
- `proval access auto-create disable <id> --yes` requires `access:read` and `access:write`
- `proval access delete <id> --yes` requires `access:write`

`access check` tests candidate credentials without saving them. `access test` tests the saved credential.

`access set` reads the current access configuration and preserves its fields, including auto create defaults. The request excludes `id`, timestamps, and `hasDefault*` flags. Stored secrets are omitted so the server keeps the existing values.

`access auto-create enable` accepts exactly one of `--config <json>` or `--config-file <path>`. The config accepts only `default*` fields of the access update input. Unknown keys and invalid value types are rejected before the request. The JSON may contain `defaultWebhookSecret` or `defaultWebhookSigningToken`, so use `--config-file` and protect that file instead of passing secrets as an argument. The command preserves existing default fields and turns `autoCreateEnabled` on.

Stored and supplied defaults together must be complete. A new access has almost no stored defaults, so the first config needs every field below. The command lists all missing fields before it changes anything. GitLab also accepts `defaultWebhookSigningToken` in place of `defaultWebhookSecret`.

```json
{
    "defaultWebhookSecret": "<webhook secret>",
    "defaultModelProviderId": 1,
    "defaultModelName": "<model name>",
    "defaultLanguage": "English",
    "defaultPrEnabled": true,
    "defaultPrMinAccessLevel": 0,
    "defaultPrInlineReview": true,
    "defaultPrReviewOnPush": "on_every_push",
    "defaultPrReviewOnTrigger": true,
    "defaultPrReviewOnClose": "continue",
    "defaultPrIgnoreDraft": true,
    "defaultPrReplyEnabled": true,
    "defaultPrMentionOnly": false,
    "defaultIssueEnabled": true,
    "defaultIssueMinAccessLevel": 0,
    "defaultIssueCommentOnOpenEnabled": true,
    "defaultIssueLabelOnOpenEnabled": true,
    "defaultIssueReplyEnabled": true,
    "defaultIssueMentionOnly": false
}
```

`access auto-create disable --yes` clears stored auto create defaults and secrets. `access delete --yes` removes the access configuration.

### Settings and tokens

- `proval settings get` requires `settings:read`
- `proval settings set <field> <true|false>` requires `settings:read` and `settings:write`
- `proval settings prompt get` requires `settings:read`
- `proval settings prompt set --file <path>` requires `settings:write`
- `proval settings prompt clear --yes` requires `settings:write`
- `proval token` explains why token management is dashboard only

`settings set` accepts `isAuthEnabled`, `isRegistrationEnabled`, `isRerunInterruptedActivity`, and `isWaitForRunningActivityOnShutdown`. It reads the current settings and sends the full settings object with the changed field.

`settings prompt get` reads `userPrompt` from the settings endpoint. `settings prompt set` trims the file, rejects an empty one, enforces the `50000` character limit from `USER_PROMPT_MAX_LENGTH`, and sends `userPrompt`. `settings prompt clear` sends `userPrompt: null` and requires `--yes`.

## Output modes

- Table mode is the default and is meant for a person at a terminal
- `--json` prints one JSON document for scripts
- `--agent` prints one JSON object per line for agents

Errors and guidance are written to stderr so machine output stays clean. `--agent` takes precedence over `--json` when both are present. Version output is an object `{"name":"proval","version":"0.1.0"}` in JSON and agent modes. `activity log --follow` prints one JSON entry per line in table and agent modes.

## Secret input and confirmation

Commands that accept a webhook secret, API key, access token, or signing token use exactly one of `--secret-stdin` or `--secret-file <path>`. The CLI removes one trailing newline and rejects an empty value. Secrets are never accepted as command line arguments, so they do not land in shell history. `auth login --token` remains the exception for existing scripts. `access auto-create enable` also accepts `--config-file <path>` so a config that contains webhook secrets can stay out of shell history.

Destructive commands require `--yes`. This covers repository, model provider, access, and prompt deletion, auto create disable, comment deletion before retry, and cancellation of a running activity. Missing confirmation is a usage error and no change request is sent.

## Exit codes

- `0` means the command succeeded
- `1` means an API error or a connection failure
- `2` means a usage error, a flag without its value, missing credentials, invalid input, or a rejected confirmation

Only stdout carries command output. Errors and hints go to stderr.

## Upgrade

Run the install command again for your platform. The installer downloads the latest release, verifies `SHA256SUMS`, and replaces the binary in place. A failed install leaves the existing binary untouched. To stay on a fixed version, set `PROVAL_CLI_VERSION` before you run the installer. The CLI has no self updater.

## Uninstall

Delete the installed binary.

Linux and macOS

```bash
rm ~/.local/bin/proval
```

Windows PowerShell

```powershell
Remove-Item "$env:LOCALAPPDATA\Programs\proval\proval.exe"
```

If you used `PROVAL_INSTALL_DIR` or `XDG_BIN_HOME`, delete `proval` from that directory instead.

Settings and credentials live in `~/.config/proval` on every platform, including Windows. When `XDG_CONFIG_HOME` is set, Proval uses `$XDG_CONFIG_HOME/proval` instead. `proval auth logout` removes the stored credentials file. Delete the whole config folder only if you also want to remove saved credentials and local settings.

## Troubleshooting

### `proval` is not found

The install directory is not in PATH. Add it to your shell profile or run the exported PATH line printed by the installer. On Windows apply the printed PowerShell command and open a new terminal.

### The CLI says it is not authenticated

Run `proval auth login --url <instance> --token <token>` or set both `PROVAL_API_URL` and `PROVAL_API_TOKEN`. A missing credential is exit code 2.

### A request returns 403

A missing scope returns a message naming the scope the route needs. Check the token scopes in the dashboard under Settings. The message `This route is not available to api token` can also mean the instance is older than the CLI and does not have the scope rule for that route. Update the instance and check the CLI version with `proval --version`.

### The installer reports an unsupported platform

Linux musl, Intel Macs, and Windows ARM64 are not supported. Use glibc Linux on x64 or arm64, an Apple Silicon Mac, or Windows x64. Git Bash on Windows prints the PowerShell install command instead of installing.

### The installer reports a checksum mismatch

The downloaded archive does not match `SHA256SUMS`. The existing binary stays in place. Retry the install. If the mismatch continues, download the archive and `SHA256SUMS` from GitHub Releases and run `sha256sum <archive>` or `shasum -a 256 <archive>`. Compare the printed hash with the matching line in `SHA256SUMS`. When you downloaded all four archives and `SHA256SUMS` into one folder, check them together with `sha256sum --check SHA256SUMS` or `shasum -a 256 -c SHA256SUMS`.

### The installer cannot write to the install directory

Set `PROVAL_INSTALL_DIR` to a directory your user can write. The installer never calls `sudo` and never edits shell startup files.

### macOS or Windows warns about the binary

macOS releases use ad hoc signing, so Gatekeeper may ask for confirmation. Windows releases are not code signed, so SmartScreen may warn about an unrecognized app. Continue only when the archive came from the official GitHub release and the checksum matches. Always verify `SHA256SUMS`.

### `PROVAL_CLI_VERSION` is rejected

Use the `X.Y.Z` format such as `0.1.0`. The `v` prefix and `cli-` prefix are not accepted.
