# Legal Notice & Attribution

**Signet** is a modified, enterprise-focused fork of **Proval**.

- **Original project:** Proval — <https://github.com/seoes/proval>
- **License:** GNU Affero General Public License v3.0 (AGPL-3.0). See [LICENSE](./LICENSE).
- **Fork repository:** <https://github.com/MVoikolesco/Signet>
- **Date of modification notice:** 2026-12-28

## Notice of Modification

This work has been modified from the original Proval codebase. In accordance with Sections 4, 5, and 13 of the GNU AGPL v3.0:

- The entire modified work, including all additions below, remains licensed under the **GNU Affero General Public License v3.0**.
- The original `LICENSE` file is preserved verbatim.
- Users interacting with Signet over a computer network are provided access to the Corresponding Source via the source link in the dashboard Settings footer and the fork repository above.

## Summary of Changes

- Rebranded user-facing identity, documentation, dashboard UI, and agent prompts from Proval to **Signet** with a new geometric Signet seal icon.
- Added **Company Knowledge Base** (SQLite FTS5 indexing, Obsidian/Markdown parsing with wikilinks and backlinks, Git repository and local directory sources, scheduler, push webhooks, agent tools, and PR pre-fetch).
- Added **Global Review Defaults** (instance-wide default language and unified instance instructions with bulk apply actions).
- Added **Inline Multi-Select Bulk Edit** directly on the Repository list with a floating action bar and tabbed override modal.
- Added **Manual Pull Request Review Rerun** from the dashboard activity view.
- Enhanced pull request review pipeline with local dependency/config discovery, cross-service contract verification, trust-boundary checks, English internal handoffs with target-language translation at publishing time, and single-sided line fallbacks.
- Simplified Knowledge Base onboarding with auto-loading provider repositories, bulk multi-repo import, multi-select include path presets, and Sync All.
