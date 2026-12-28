# Proval agent benchmark

Measures the real Proval review agent with a real model against the frozen
Martian offline review benchmark dataset. Every review runs against a local
Git workspace through MockProvider, so no comment ever leaves the machine.

## Configuration

Model credentials come from `.env.benchmark` at the repo root, see
`.env.benchmark.example`. The file holds `LLM_BASE_URL`, `LLM_API_KEY`,
`LLM_MODEL`, and optionally `LLM_PROVIDER` (default `openai`). Credentials
are never written into any artifact. Recorded config goes through an explicit
safe field list and URLs are stripped of userinfo.

`LLM_CONCURRENCY` and `BENCHMARK_CASE_CONCURRENCY` override `llmConcurrency`
and `caseConcurrency` in `profile.json`. `llmConcurrency` is `null` (unlimited,
like the Proval default) unless `LLM_CONCURRENCY` is set. Parallel cases share the endpoint,
so latency is only comparable between batches with the same value.

The benchmark supports API key authentication only. OAuth providers,
including xAI OAuth, are not supported. OAuth authorization configured in
the Proval dashboard is not available to the benchmark runner.

Optional `GITHUB_TOKEN` speeds up dataset import. Without it the GitHub API
rate limit allows roughly one import pass per hour.

## Commands

Run from the repo root.

```sh
bun run benchmark run <quick|full> [--batch <id>] [--resume] [--repeat <n>] [--case <id,id...>]
bun run benchmark report <batchId>
bun run benchmark compare <baselineBatchId> <candidateBatchId>
bun run benchmark score <batchId>
bun run benchmark publish <batchId>
bun run benchmark ready
bun run benchmark list
```

- `ready` sends one tiny request so model warm up stays outside measurement.
- `run` executes a batch. `quick` is five PRs (one per project). `full` is all 50 PRs. Each selected
  PR runs once unless `--repeat` is set. `--repeat 3` reviews each selected PR three times.
- `report` generates a readable `report.md` from existing batch output.
- `compare` generates `compare-<baseline>.md` in the candidate batch directory.
- `publish` copies a local batch to your configured result repository on GitHub.
  Set `RESULT_REPO_URL` and `RESULT_REPO_TOKEN` in `.env.benchmark`. Create the
  remote repository with a cloneable `main` branch (for example one empty initial
  commit). Sensitive fields such as the model base URL and machine description
  are stripped before upload. Publishing an existing batch id replaces that
  folder and records the commit as an overwrite. The published README is generated
  from the batch files. It leads with the result, groups PRs by project and size,
  then lists every PR. A scored batch includes the score in that report.

## GitHub Actions

`.github/workflows/benchmark.yml` is a manual workflow. It runs `quick --repeat 3`, so it reviews five PRs three times each.

The workflow summary shows `report.md`. Raw batch output is attached as an artifact named `benchmark-report`.

Set `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` as repository secrets or variables before the first run. `LLM_PROVIDER` is optional.

The repository owner can run it any number of times. Every other account shares one run per rolling 24 hours. A run counts once its benchmark job has started. A rejected attempt does not count.

## GitLab CI

On a **Run pipeline** from the GitLab web UI, three manual jobs appear in the **benchmark** stage.

- **benchmark_quick_repeat_3** runs `quick --repeat 3`, so it reviews five PRs three times each.
- **benchmark_full** runs `full` with no `--repeat`, so it reviews all 50 PRs once each.
- **benchmark_full_score** runs that same `full` batch, then scores it.

After **benchmark_full_score** succeeds, **benchmark_publish** becomes playable. It publishes `full-<pipeline id>` from that job artifact and does not wait for the other benchmark jobs.

Set the same `LLM_*` variables (and optional `JUDGE_*` variables) in GitLab CI/CD settings. Set `RESULT_REPO_URL` and `RESULT_REPO_TOKEN` before starting the publish job. Each benchmark job uploads its batch directory as an artifact.

## Forgejo Actions

`.forgejo/workflows/benchmark.yml` is a manual workflow for runners with the `orange` label. Pick one option when you start it.

- **quick_repeat_3** runs `quick --repeat 3`, then scores it.
- **full** runs `full`, then scores it.
- **full_resume** continues the `full` batch of an earlier run on its original commit, then scores it.
- **publish** publishes the scored batch of an earlier run.

`full_resume` and `publish` need `run_number`, the number shown next to the earlier run in the Actions tab. To publish a resumed batch, use the number of the resume run.

`llm_model` sets the model to benchmark and falls back to `LLM_MODEL` when empty. `full_resume` needs the same model as the original run. Scoring ignores this input, so set `JUDGE_MODEL` to keep one judge across models.

Set the same `LLM_*`, `JUDGE_*` and `RESULT_REPO_*` values as repository secrets. A `full` run can take days, so raise `runner.timeout` in the runner config and `ENDLESS_TASK_TIMEOUT` in the `[actions]` section of the Forgejo config above their 3 hour default.

## Reading a result

Open `apps/api/benchmark/data/output/<batchId>/report.md` in a Markdown preview.
The runner creates it at startup, updates it after each attempt, and refreshes
it when the batch finishes or is gracefully canceled. To regenerate a report
for an existing batch, run `bun run benchmark report <batchId>`.

The report shows the model, planned workload, recorded outcome, review speed
by project and PR size, and a result row for each PR. Phase timing and token
usage are available in an expandable section. A separate table lists every
non completed attempt with its elapsed time and reason. Awaiting result counts
planned reviews without a terminal record, including any active review.

Edit the Markdown template to change the layout or short explanatory text.
The runner fills each named placeholder with a table. Raw JSON remains the
source for reproducibility and comparison.

## Source layout

The benchmark source lives in `apps/api/benchmark/`. `index.ts` is the CLI
entry point behind `bun run benchmark`. `config.ts` loads the environment,
profile file, and machine info, and `types.ts` holds the shared types. `load/`
holds the Git cache helpers (`git.ts`) and manifest validation plus case
preparation (`manifest.ts`). `run/` holds the batch scheduler and result
bookkeeping (`run.ts`), the child process for one attempt (`attempt.ts`),
measurement (`measure.ts`), the fake sender used by tests (`sender.ts`), and
attempt cleanup (`clean.ts`). `report/` holds aggregation and Markdown
rendering (`report.ts`) next to the `report.template.md` and
`compare.template.md` templates. `publish/` copies a sanitized batch to the
public result repository and rebuilds its index README.

## Batch execution

The parent process schedules one child process per review attempt, one PR at
a time. Each child owns its workdir, MockProvider, sender, and SQLite
database. The parent owns result bookkeeping and removes the workdir and
database only after the child has exited.

There is no benchmark time limit anywhere. A slow review runs until it
finishes, fails, or is canceled. The child prints a heartbeat with elapsed
time and the current phase every 30 seconds.

Avoid interrupting a benchmark batch whenever possible. If a batch is
interrupted, prefer starting the entire benchmark again as a new batch
instead of using `resume` to continue the unfinished batch.

Cancellation: press Ctrl+C once. The active child is stopped and the attempt
is recorded as `canceled`. Press again to force exit.

Resume: `bun run benchmark run <profile> --batch <id> --resume`. Attempts
that started but never wrote a terminal record are classified as
`interrupted` and stay in the report. Completed attempts are skipped. Failed
or interrupted attempts are retried with a new attempt index and the old
records are preserved. Resume checks the frozen manifest, profile file,
selected profile, case selection, repeat count, seed, agent setting, source
state, model identity, endpoint, Bun version, and machine description against
the original batch. A changed or missing value requires a new batch. Repeat
the original case selection when resuming a subset. Pass the same `--repeat`
value the batch was started with. Omit it only when the original command also
omitted it. Credential rotation does not invalidate a batch.

Comparison requires the same manifest hash in both batch records and every
completed attempt. A different or missing input identity stops comparison
before a speed change is reported. Model and agent code may differ between
the two batches. Keep the frozen manifest unchanged when testing an agent
change.

## Artifacts

Everything lives under `apps/api/benchmark/data/output/<batchId>/`.

- `run.json` batch metadata with safe reproducibility info and a fixed
  snapshot of the project, line count, and file count for each selected case.
- `result.jsonl` one appended line per attempt lifecycle event.
- `attempt/<runId>/run.json` per attempt metadata, timing, token usage,
  status, and coverage.
- `attempt/<runId>/review.json` posted comments, inline comments, emoji
  evaluation, review units, and sub agent handoffs.
- `attempt/<runId>/event.jsonl` buffered diagnostic events.
- `report.md` and `compare-<baseline>.md` readable Markdown reports.

Attempt status is one of `completed`, `incomplete`, `failed`,
`prepareFailed`, `canceled`, `interrupted`. Incomplete covers step budget
exhaustion, unexplained file coverage gaps, and a missing summary comment.
Zero findings is a valid completed outcome.

Report and comparison grouping use the fixed case snapshot in the batch.
For an older batch without a snapshot, available attempt metadata supplies
the case information. Missing size is shown as `unknown` and missing file
count as `-`, so an interruption cannot be mistaken for zero text change.

Timing fields: `prepareMs` outside the review, then `setupMs`, `planMs`,
`subWallMs`, `writingMs`, `finalizeMs` partitioning `reviewMs`. `subWallMs`
is the parallel group wall time, never the sum of sub agent durations.
Request counts, retries, compressions, and token usage are captured at the
sender boundary so compression requests are included. Request timing there
includes concurrency queue wait, so request duration sums can exceed wall
time.

## Testing

Ordinary `bun test` verifies the runner without a model. A deterministic fake
sender (`BENCHMARK_FAKE_SENDER=scripted|slow|fail|compress-once|
plan-loop-forever|no-handoff`) drives the production flow against a small
local git fixture and checks phase ordering, parallel wall time, compression
accounting, failure records, cancellation, and preparation failure. Report
and compare logic is verified with a deterministic result fixture.
Publish sanitization and index tables are covered in
`apps/api/benchmark/publish/publish.test.ts`. The file URL git push exercise
runs when the test runner can spawn `git` and is skipped otherwise.

Real model execution is manual. Run `ready` first, then run `quick`, and
only run `full` after input identity and metric collection look right. If the
execution environment kills a job, the next resume records it as
`interrupted`, never as successful.
