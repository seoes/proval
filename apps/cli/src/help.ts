export const HELP_TEXT = `proval, a command line client for a Proval instance

Usage
  proval <command> [arguments] [flags]

Version
  proval --version
  proval -v
  proval version

Authentication
  proval auth login --url <instance> --token <token>
  proval auth status
  proval auth logout
  proval auth whoami

Repositories
  proval repo list [--match <text>]                                      [repository:read]
  proval repo show <repo>                                                [repository:read]
  proval repo add --access <id> --repository <id|fullName> --model-provider <id> --model-name <name> (--secret-stdin|--secret-file <path>) [--signing-token]
                                                                          [access:read, repository:write]
  proval repo enable <repo>                                              [repository:read, repository:write]
  proval repo disable <repo>                                             [repository:read, repository:write]
  proval repo set <repo> <field> <value>                                 [repository:read, repository:write]
  proval repo delete <repo> --yes                                        [repository:read, repository:write]
  proval repo refresh-path <repo>                                        [repository:read, repository:write]
  proval repo webhook-secret <repo> (--secret-stdin|--secret-file <path>) [repository:read, repository:write]
  proval repo webhook-signing-token <repo> (--secret-stdin|--secret-file <path>) [repository:read, repository:write]
  proval repo bot <repo>                                                 [repository:read]

  Repo add connects a repository from an existing access and prints the webhook setup link.
  Repo set accepts any of: autoRetry, maxRetries, prTriageEnabled, prArtifactEnabled,
  issueLabelOnOpenEnabled, prReviewOnClose, prAllowedTargetBranchList, modelProviderId,
  reasoningEffort, plus the existing repository fields.

Reviews
  proval review trigger <repo> <iid> [--force]   [repository:read]   (needs an API route that is not released yet, see issue #67)

Activities
  proval activity list [--status <list>] [--type <list>] [--repo <id|path>] [--from <YYYY-MM-DD>] [--to <YYYY-MM-DD>] [--page <n>] [--limit <n>]
                                                                          [activity:read, repository:read for --repo <path>]
  proval activity summary [--range <24h|7d|30d|mtd|year>] [--repo <id|path>]
                                                                          [activity:read, repository:read for --repo <path>]
  proval activity show <id>                                               [activity:read]
  proval activity status <id>                                             [activity:read]
  proval activity artifact <id> [--name <name>]                           [activity:read]
  proval activity log <id> [--follow]                                     [activity:read]
  proval activity cancel <id> [--yes]                                     [activity:read, activity:write]
  proval activity retry <id> [--model-provider <id> --model-name <name> [--reasoning-effort <value>]] [--delete-comment --yes]
                                                                          [activity:write]

  Activity status values: queued, started, completed, failed, canceled.
  Activity types: pr_review, pr_reply, issue_open, issue_reply. Filter lists are comma separated.
  With --follow, log prints one JSON entry per line and stops when the activity is no longer running.

Model providers
  proval model list                                                      [model:read]
  proval model show <id>                                                 [model:read]
  proval model available <id>                                            [model:read]
  proval model catalog <modelId>                                         [model:read]
  proval model add --provider <openai|openai_responses|anthropic> --label <text> --base-url <url> (--secret-stdin|--secret-file <path>)
                                                                          [model:write]
  proval model set <id> <field> <value>                                  [model:write]
  proval model api-key <id> (--secret-stdin|--secret-file <path>)        [model:write]
  proval model verify <id> --model-name <name>                           [model:write]
  proval model check --provider <openai|openai_responses|anthropic> --base-url <url> --model-name <name> (--secret-stdin|--secret-file <path>)
                                                                          [model:write]
  proval model reset-limit <id>                                          [model:write]
  proval model delete <id> --yes                                         [model:write]

  Model set accepts: provider, label, baseUrl, timeoutSecond (10-7200),
  requestConcurrency, activityConcurrency, reviewUnitCap, earlyLimitFiveHourPercent,
  earlyLimitWeeklyPercent, earlyLimitMonthlyPercent. Concurrency, cap and percent fields
  accept "none" for null.

Access
  proval access list [--provider <gitlab|forgejo>]                       [access:read]
  proval access show <id>                                                [access:read]
  proval access repository <id>                                          [access:read]
  proval access add --provider <gitlab|forgejo> --name <name> --base-url <url> (--secret-stdin|--secret-file <path>)
                                                                          [access:write]
  proval access test <id>                                                [access:write]
  proval access check --provider <gitlab|forgejo> --base-url <url> (--secret-stdin|--secret-file <path>)
                                                                          [access:write]
  proval access token <id> (--secret-stdin|--secret-file <path>)         [access:write]
  proval access set <id> <name|baseUrl> <value>                          [access:read, access:write]
  proval access auto-create enable <id> (--config <json>|--config-file <path>) [access:read, access:write]
  proval access auto-create disable <id> --yes                           [access:read, access:write]
  proval access delete <id> --yes                                        [access:write]

  Access auto-create enable accepts exactly one of --config <json> or --config-file <path>.
  The config accepts only default* fields of the access update input. The JSON may contain
  defaultWebhookSecret or defaultWebhookSigningToken, so use --config-file and protect that file.

Tokens
  proval token                                   (explains why tokens are managed in the dashboard)

Instance
  proval settings get                                                    [settings:read]
  proval settings set <field> <true|false>                               [settings:read, settings:write]
  proval settings prompt get                                             [settings:read]
  proval settings prompt set --file <path>                               [settings:write]
  proval settings prompt clear --yes                                     [settings:write]

Flags
  --json    one JSON document, for scripts
  --agent   one JSON object per line, for agents
  --help    this text

Secrets are read from stdin (--secret-stdin) or a file (--secret-file <path>),
never passed as an argument. Use --yes for destructive commands.

A repository may be given as its Proval id or as its path, so "druxt/druxt.js"
and "6" both work.

Credentials come from PROVAL_API_URL and PROVAL_API_TOKEN when both are set,
otherwise from the file written by "proval auth login".
`;
