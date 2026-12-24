# Project memory

## Product intent & audience

- Utility workflow project: download a Telegram bot archive from Google Drive and extract its files, without installing external libraries or running the bot.
- Audience: a single user (Arabic-speaking) managing their own Telegram bot files; not a public-facing app.

## Brand personality & voice

- N/A — task-oriented tooling project, no branding.

## Visual design & UX direction

- N/A — no UI/design layer observed so far.

## Decisions, constraints & rationale

- Bot files (e.g. `David.js`, `index.js`, `config.json`) were moved to the project root; the temporary folder containing them was deleted. Root-level placement is the user's preferred structure.
- Constraint: no external library installations; extraction must be done with built-in capabilities.
- Constraint: the bot itself must not be executed — file handling only.

## Open questions & assumptions

- Assumption: the Google Drive source link/credentials handling will come from user input each session; no secure storage currently in place — if tokens/credentials are needed later, keep them out of memory and reference secure storage only.
- Unresolved: whether the bot needs config values (`config.json`) populated for future runs, or whether the user will edit them manually.