# Alternatives pages

This folder owns every comparison page under `/alternatives`. Read this whole file before you add or edit a competitor. The root `AGENTS.md` rules still apply.

## Why these pages exist

Readers usually arrive while choosing a code review tool. Each page should give them an accurate picture of both products so they can pick the one that fits their team, even when that is not Proval. When Proval does fit, starting it should be easy.

Competitors, their users, and our own contributors can all read these pages and this guide. Write every page so that the team behind the other product would find it accurate and fair.

## How it works

```
src/lib/alternative/
├── AGENTS.md            # this file
├── competitorList.ts    # Competitor type and COMPETITOR_LIST (glob of app/*.ts, sorted by RANK_LIST)
└── app/
    └── <slug>.ts        # one competitor per file, the file name is the slug
```

One file in `app/` produces all of the following with no other change.

| Output                                           | Source                                                      |
| ------------------------------------------------ | ----------------------------------------------------------- |
| `/alternatives/<slug>` page                      | `src/lib/components/AlternativeCompare.svelte`              |
| Row in the `/alternatives` list                  | `summary` and `name`                                        |
| `sitemap.xml` entry with `lastmod`               | `verifiedAt`                                                |
| JSON-LD (`WebPage`, `BreadcrumbList`, `FAQPage`) | `title`, `description`, `verifiedAt`, `faqList`             |
| `/og-<slug>.png` card                            | `name` and `ogSubtitle`, rendered by `scripts/render-og.ts` |
| Links from other pages in the same category      | `category`                                                  |
| `llms.txt` entry                                 | `name`, rendered by `src/routes/llms.txt/+server.ts`        |

Do not add a route, a sitemap line, or an OG card by hand. If something does not show up, fix the shared code once.

Both routes load data in `+page.server.ts`. Keep it that way, or every competitor ends up in the client bundle.

## Adding a competitor

1. Research the competitor (see Research below). Do not write anything before the facts are collected with sources.
2. Copy `app/coderabbit.ts` to `app/<slug>.ts`. It is the reference entry and fills every field.
3. The slug is the lowercase product name with spaces turned into hyphens (`coderabbit`, `github-copilot`).
4. Fill the fields using the Field guide below.
5. Add the slug to `RANK_LIST` in `competitorList.ts` at its popularity rank. The build fails if it is missing.
6. Run the checks in Verification.
7. Go through the Final checklist.

The file shape is fixed.

```ts
import type { Competitor } from "../competitorList";

export default {
    name: "CodeRabbit",
    // ...
} satisfies Omit<Competitor, "slug">;
```

## Field guide

Required fields must be filled for every entry. Optional fields turn on a page section when present, and the section is hidden when the field is missing.

### Required

| Field              | What to write                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`             | Official product name with its own casing (`CodeRabbit`, not `Coderabbit`).                                                                                                                                                                                                                                                                                                                               |
| `category`         | `ai-review` for LLM pull request reviewers, `code-quality` for static analysis and SAST platforms, `review-platform` for Git hosts and review servers. Each page links to up to four others in the same category.                                                                                                                                                                                         |
| `title`            | Under 60 characters, ends with `\| Proval`. Name the other product the way people refer to it, for example `Open Source, Self-Hosted X Alternative \| Proval`. Add `Code Review` when the name is shared with an unrelated product or review is a side feature (Graphite, Codex). Drop `Open Source, Self-Hosted` when the other product is already both (PR-Agent) and name the real difference instead. |
| `description`      | 140 to 160 characters. Start with the most specific difference for this competitor (a seat minimum, a billing meter, a missing Git provider), then say what Proval is.                                                                                                                                                                                                                                    |
| `heroLead`         | The H1. One plain sentence, for example `The X alternative you host yourself`. No question marks, no hype.                                                                                                                                                                                                                                                                                                |
| `intro`            | Two sentences under the H1. First what Proval does in common with X, then the core difference.                                                                                                                                                                                                                                                                                                            |
| `verdict`          | Two sentences. When Proval fits and when X fits. Both must be fair.                                                                                                                                                                                                                                                                                                                                       |
| `ogSubtitle`       | One sentence under 75 characters for the social card titled `Proval vs <name>`.                                                                                                                                                                                                                                                                                                                           |
| `summary`          | Row in the list page. See Summary below.                                                                                                                                                                                                                                                                                                                                                                  |
| `compareGroupList` | The main comparison table. See Compare table below.                                                                                                                                                                                                                                                                                                                                                       |

### Optional, but expected for a published page

| Field                                  | Section it turns on                                                    | What to write                                                                                                                                                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verifiedAt`                           | Sitemap `lastmod`, JSON-LD `dateModified`, date after the source links | `YYYY-MM-DD` of the day you checked the sources.                                                                                                                                                                                        |
| `sourceList`                           | Source links under the table                                           | Every URL a fact came from. Short labels like `Pricing`, `Self-hosted`.                                                                                                                                                                 |
| `shortfallList`                        | Where X is ahead                                                       | Four to six cards. Each title is a short phrase, each body is one or two sentences.                                                                                                                                                     |
| `pickProvalList`, `pickCompetitorList` | Which one fits your team                                               | Four items each, written as conditions (`You use Forgejo, Gitea, or Codeberg`). Both lists are required together.                                                                                                                       |
| `faqList`                              | FAQ and `FAQPage` JSON-LD                                              | Four to six questions people actually search. See FAQ below.                                                                                                                                                                            |
| `dataFlowList`                         | Where your code goes                                                   | Three nodes for the competitor path, for example `["Your Git provider", "X cloud", "OpenAI and Anthropic"]`. The first node is shown as your infrastructure, the rest as third party. Only add it when you know who processes the code. |
| `pricePlanList`, `pricingNote`         | Cost calculator                                                        | The calculator supports per review pricing only for now. `perReview` is USD per review. Put plan limits like file caps in `pricingNote`. For seat based pricing, leave it out and describe seats in the table.                          |
| `migration`                            | Moving from X                                                          | Only when X has a config file. `code` is a realistic example, `mapList` maps each key to the exact Proval setting label.                                                                                                                |

### Summary

Every entry uses the same criteria so the list can compare hundreds of tools.

| Key               | `true` means                                                                                                                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pricing`         | Short string, under 35 characters, for example `$1 to $3 per review`, `$30 per seat`.                                                                                                                                                          |
| `pullRequest`     | The product itself posts review comments on pull requests when they open or update, through its app or its own CI integration. Status checks or a separate report only mean `false`.                                                           |
| `issue`           | The product itself comments on or labels new issues on the Git host without a command. Reading issues as review context, command only replies, or a separate agent that turns issues into pull requests mean `false`.                          |
| `dataOwnership`   | Without an Enterprise contract, a license deal, or a seat minimum, a team can run it so code stays on its own infrastructure and reaches only a model endpoint it chooses. A self-hosted part that still calls the vendor cloud means `false`. |
| `ownModel`        | Any paying customer can point it at their own model or API key, including a local model. Enterprise only means `false`.                                                                                                                        |
| `openSource`      | The product that customers use is under an open source license. When the company also maintains a separate open source project, the value stays `false` and the table names that project with a link.                                          |
| `gitProviderList` | Git providers the product itself reviews pull requests on, from `github`, `gitlab`, `forgejo` (also Gitea), `bitbucket`, `azure-devops`, `gerrit`. Beta and plan limited support counts, a CLI or a separate fork does not.                    |

Set a value only when a source confirms it. Never default a competitor to `false` because you could not find the answer. Keep researching, or hold the entry back until the fact is confirmed. The list page footnote in `src/routes/alternatives/+page.svelte` only summarizes them, so it rarely needs to change.

### Compare table

- The first group should be about cost and hosting. Order rows by how much they matter to a buyer.
- Use `true` and `false` for yes or no capabilities. Use a short string when the answer needs nuance, for example `Enterprise with 500+ seats`.
- Include rows where the competitor wins. A table where Proval wins every row is wrong by definition.
- Use the same wording for Proval rows across entries so pages stay consistent. Copy from `app/coderabbit.ts`.
- Keep each cell under about 70 characters.

### FAQ

- Write questions the way people type them into search. `Can I self-host X?`, `Is there an open source alternative to X?`, `Does X support Forgejo?`, `Can I use X with Ollama?`, `Is Proval cheaper than X?`.
- Start each answer with a direct answer (`Yes.`, `Only on the Enterprise plan.`), then one or two sentences of detail.
- Answers must agree with the table and sources.

## Research

Facts about competitors change often. Every claim needs a source you opened during this task.

1. Delegate web research to a sub agent, following the web browsing rules in the user instructions. Ask for the facts below, each with a source URL and a near quote, and ask it to mark anything it could not confirm as UNVERIFIED.
2. Collect at least these facts.
    - Pricing model (per seat, per review, usage credits), plan names, prices, and who counts as a seat.
    - Free tier and open source program.
    - Self-hosting availability, which plan, and any seat minimum or contract.
    - Whether customers can bring their own model or API key, and on which plan.
    - Supported Git providers, cloud and self-managed.
    - Main features beyond review (IDE, CLI, autofix, linters, indexing, learnings).
    - Where code is processed, which model vendors receive it, retention, training policy, certifications.
    - Open source status of the product itself.
    - Config file name and main keys, if any.
3. Never publish an UNVERIFIED fact. Leave the row out or phrase it as unknown.
4. Do not guess numbers. Use the price shown on the official pricing page or docs, and write `~` only when the vendor itself gives a range.
5. Prefer official docs and pricing pages over blogs, reviews, or comparison sites.
6. Set `verifiedAt` to the research date and put every URL in `sourceList`.

## Proval facts

Write Proval claims only from the code and docs in this repository. Do not copy marketing copy from other pages without checking it.

| Topic                                 | Source of truth                                                 |
| ------------------------------------- | --------------------------------------------------------------- |
| Repository settings and their meaning | `packages/db/src/schema.ts` (`repositoryTable`)                 |
| Setting labels as users see them      | `apps/client/src/lib/components/organism/RepositoryForm.svelte` |
| Model providers and protocols         | `apps/web/src/content/docs/set-llm.md`, `oauth.md`              |
| Deployment                            | `apps/web/src/content/docs/quick-start.md`, `kubernetes.md`     |
| Git providers                         | `apps/api/src/git-provider/`                                    |
| Token usage and cost                  | `apps/api/benchmark/data/output/*/attempt/*/run.json`           |

What Proval does today.

- Reviews pull requests on GitHub, GitLab, and Forgejo. Gitea and Codeberg work through the Forgejo compatible API.
- Auto Review set to Off, First push, or Every push. Ignore draft pull requests. Allowed target branches. Review on trigger word (`@proval review`).
- Summary plus optional inline comments with severity, reason, and code suggestion.
- Custom prompt, review language, and reasoning effort per repository. Model is chosen per repository.
- Replies to comments on pull requests and issues, with a Mentioned only option.
- Comment and labels when an issue opens.
- Minimum access level for who can trigger it, and auto retry.
- Model endpoints are OpenAI compatible Chat Completions, OpenAI Responses, or Anthropic Messages. ChatGPT and xAI subscriptions through OAuth are for personal use only.
- Runs as one Docker image with SQLite, secrets encrypted with `ENCRYPTION_KEY`, and a dashboard with token usage per model and repository.

What Proval does not do. Never claim these.

- No IDE extension, CLI review, autofix commits, test or docstring generation.
- No built in linters or security scanners.
- No code graph, repository index, or long term learnings.
- No Bitbucket or Azure DevOps.
- No glob path filters. Paths to skip go in the custom prompt.
- No pull request approval in the product. Approve tools exist in `apps/api/src/agent/pull-request/tool/` but no agent uses them yet.
- No hosted or SaaS version.

If the code changes, update both lists here in the same change.

### Cost

The calculator uses the median tokens per review from benchmark batch `full-790` (146 reviews). The constants live in `AlternativeCompare.svelte`. Token usage varies a lot between batches and settings, and some batches used several times more. When the benchmark is rerun, take the median of the latest full batch run with default repository settings, whichever way it moves the numbers, and keep the page text that tells readers to measure their own usage.

Never claim Proval is cheaper in general. With a frontier model a Proval review can cost as much as a SaaS review, and the page states this.

## Writing rules

- English only. Plain, short sentences.
- Follow the root rules. No em dash, no semicolon, and no colon in prose. Hyphens only inside established terms like `self-hosted`.
- Be specific. `Self-hosting needs Enterprise with 500+ seats` beats `Limited self-hosting`.
- Be fair. Say what the competitor does better without hedging, and never call a competitor bad.
- Write for the reader. Use product names where a person would naturally use them, and do not repeat phrases to target search.
- No unverifiable claims about Proval either, such as setup time or review quality, unless measured.
- Keep the same voice and Proval wording as `app/coderabbit.ts`.

## Design rules

- Every competitor uses `AlternativeCompare.svelte`. Never fork it per competitor.
- When a page needs something new, add an optional field to `Competitor` and a conditional section in the component, so other entries keep working.
- Match the home page. Sections use `border-t border-neutral-100 py-24 md:py-32`, headings use the `heading` snippet, buttons are the white pill on gradient and the outline pill.
- Colors come from `packages/asset/token.css` through CSS variables (`--primary`, `--primary-text`, `--primary-muted`, `--diff-*`). Do not hardcode hex values.
- The list page reads only `slug`, `name`, and `summary`. Do not pass more data to it.

## Updating an existing entry

1. Research again with the steps above.
2. Update every changed fact, its row, FAQ answers that mention it, `summary`, and `sourceList`.
3. Set `verifiedAt` to the new date.
4. Re-read `shortfallList` and both pick lists against current Proval facts.

`qodo`, `greptile`, and `graphite` were written before this guide. Bring them up to it with a full research pass, `verifiedAt`, `sourceList`, `shortfallList`, pick lists, and FAQ.

## Verification

Run from `apps/web`.

```bash
bun run check
bun run build
```

Then confirm these.

- `dist/alternatives/<slug>.html` exists.
- `static/og-<slug>.png` exists and is 1200x630.
- `dist/alternatives.html` contains `href="/alternatives/<slug>"`.
- `dist/sitemap.xml` contains the page, with `lastmod` when `verifiedAt` is set.
- Open `/alternatives/<slug>` in `bun run dev` at desktop and mobile width when a browser is available. Check that no section is empty and the table does not overflow its cells.

## Final checklist

Facts

- [ ] Every competitor fact has a source in `sourceList`, opened during this task.
- [ ] No UNVERIFIED fact is on the page.
- [ ] Prices match the official pricing page, and the pricing model (seat, review, credit) is named.
- [ ] `verifiedAt` is today.
- [ ] Every Proval claim is in the What Proval does today list, and nothing from the does not list appears.

Fairness

- [ ] The compare table has rows where the competitor wins.
- [ ] `shortfallList` has at least four honest items.
- [ ] `pickCompetitorList` describes real reasons to stay with the competitor.
- [ ] Cost content does not claim Proval is always cheaper.

Content

- [ ] `title` under 60 characters, `description` 140 to 160 characters, `ogSubtitle` under 75 characters.
- [ ] `summary` booleans follow the definitions in Summary.
- [ ] FAQ answers start with a direct answer and agree with the table.
- [ ] No em dash, semicolon, or colon in prose. No phrases repeated to target search.

Build

- [ ] `bun run check` passes with no errors.
- [ ] `bun run build` passes and the outputs in Verification exist.
- [ ] No PNG is committed.
