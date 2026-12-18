# AGENTS.md — Shortlist Chrome Extension

Knowledge base for AI coding agents working in `imRahul05/shortliistt`.

## Overview
Shortlist is a **100% local, zero-bundler Chrome Extension (Manifest V3)** for job matching, live resume tailoring (Resume Studio), cover letters, application Q&A, form autofill, and application tracking. No backend server, no API keys; optional on-device AI uses Chrome's built-in Gemini Nano (`LanguageModel`, `Summarizer`, `Proofreader`).

## Repository Layout
```
manifest.json            MV3 manifest (minimum Chrome 116, fixed `key` -> stable extension ID)
background.js            ES-module service worker: job scoring, badge, side panel lifecycle, autofill orchestration, tracker alarms
content/
  job-meta.js            Classic script loaded before extract.js: title/company/location cleaners, page-title splitter (LinkedIn, Indeed, Greenhouse, Lever, generic), job-board blocklist
  extract.js             Content script (all_frames): DOM / JSON-LD / site selectors -> { title, company, location, description, url }
  widget.js              Content script (all_frames, UI only in top frame): Shadow DOM floating card in 4 corners (br/bl/tr/tl)
sidepanel/
  sidepanel.html|css|js  Main extension UI: Match · Apply (Autofill + Q&A + Cover Letter) · Tracker · Profile · Settings
studio/
  studio.html|css|js     Resume Studio & Cover Letter editor: live ATS score, tailoring, proofreading, PDF/DOCX/TXT export
lib/
  skills.js              ~250 skill taxonomy, aliases, families, implications
  matcher.js             Deterministic ATS scorer (55% skills, 15% exp, 15% keywords, 10% title, 5% edu; must-have caps at 55/75)
  resume-parser.js       PDF (bundled pdf.js 4.10) / DOCX / TXT -> rich text (bold, italic, hyperlinks)
  resume-model.js        Rich text <-> editable model, HTML render, tailoring & reordering helpers
  docx.js                Dependency-free OOXML DOCX writer (with hyperlinks, zero headers/footers)
  letter.js              Cover letter template & metadata helpers
  ai.js                  Chrome built-in AI (Prompt, Summarizer, Proofreader APIs) + prompt builders
  ai-guide.js            Shared AI writing rules, candidate facts, and `[placeholder]` cleaner
  field-memory.js        Learn from the user's edits to autofilled fields (`fieldMemory` in storage): record, look up, forget, anonymous report
  autofill.js            Self-contained injected scripts (`scanForm`, `autofillPage`, `clickAction`, `scrollToField`) for chrome.scripting.executeScript
  storage.js             chrome.storage.local keys, defaults (`DEFAULT_SETTINGS`), import/export
  tracker.js             Application tracker statuses & 7-day follow-up notifications
  importers.js           GitHub public API & LinkedIn ZIP/CSV local profile importers
  text.js, theme.js, ui.js, ui.css   Shared utilities, light/dark theme, UI helpers
test/
  run.mjs, fixtures.mjs  Node ESM test suite (`node test/run.mjs`)
website/                 Next.js landing page (separate project; do not touch for extension-only tasks)
```

## Critical Invariants & Gotchas
1. **Zero bundler / native ES modules**: Extension scripts (`background.js`, `sidepanel/`, `studio/`, `lib/`) run directly in Chrome without a build step. Content scripts (`content/job-meta.js`, `content/extract.js`, `content/widget.js`) are classic IIFEs (not ES modules).
2. **`lib/autofill.js` serialization**: Functions passed to `chrome.scripting.executeScript({ func })` (`scanForm`, `autofillPage`, `clickAction`, `scrollToField`) **must be completely self-contained** — they cannot reference outer module-scope variables or imports.
3. **Side panel lifecycle**: `manifest.json` registers a global per-window side panel. Open/close state is tracked via a `chrome.runtime.connect({ name: 'sidepanel:<windowId>' })` port from `sidepanel/sidepanel.js` to `background.js` (skipped when `sidepanel.html` is opened as a regular tab via `chrome.tabs.getCurrent()`). `background.js` broadcasts `{ type: 'panel-state', open }` to tabs in that window; `content/widget.js` keeps `userMin` (manual) separate from `panelOpen` (auto-minimize) and `expandedWhileOpen`.
4. **Score consistency**: Widget (`background.js`), Sidepanel (`sidepanel.js`), and Studio (`studio.js`) must compute match scores consistently using `effectiveProfile(resume, profile, profileData)` (and respect saved `tailored[job.url]` when present) so the score displayed on-page matches the score inside Studio.
5. **PDF print export (`studio/`)**: Uses `window.print()`. `@page` MUST use `margin: 0` so Chromium never injects browser headers/footers (timestamp, `document.title` repeated name, `chrome-extension://` URL, page count). Page margins live inside `.page` during `@media print`.
6. **Job extraction (`content/extract.js`)**: Never let `og:site_name` or generic fallbacks set `company` to a job board / ATS name (e.g., Wellfound, LinkedIn, Indeed, Glassdoor, Greenhouse, Lever, Workday, Ashby). Always validate company names through the job-board blocklist (`JOB_BOARD_NAME` in `content/job-meta.js`). `extract.js` returns `meta.weak` (fields it could not read from a known site, structured data or the page title); AI refinement (`refineJob` in `background.js`, `groundJobMeta` in `lib/ai.js`) may only fill weak fields, and only with values whose words appear on the page. Keep `tier === 'company'` JD lines available in `jobBrief()` for Q&A, cover letters, and insights.
7. **Consent boxes**: Terms/consent/certify checkboxes are never ticked automatically. `autofillPage` ticks them only when called with `agreeTerms: true`, which no UI does; Smart Fill stops before Next and the computer-use agent pauses so the user ticks them.
8. **Plain text in forms**: AI output can contain Markdown. Anything written into a page field or shown as an answer goes through `toPlainText` (`lib/text.js`; inline copy in `autofillPage`), and `fitValue` trims it to the field (single line for inputs, maxlength, numbers for number inputs).
9. **Resume writing**: Summaries and bullets follow `RESUME_RULES` and `BANNED_PHRASES` in `lib/ai-guide.js`. AI output passes `scrubCliches`, and rewritten bullets must pass `bulletIsGrounded` (no new numbers or skills) or the original bullet is kept.
10. **Name fields & learned edits**: `middle`, `preferred` and `otherName` rules sit before `first`/`last` in both RULES copies and fill only from `profile.middleName` / `preferredName`; screening and AI answers never fill them (`OWN_NAME_KEYS`, `NO_GUESS_KEYS`). User corrections are watched in `autofillPage` (trusted input only, never secrets or ID numbers), stored by `lib/field-memory.js`, and applied before AI. The injected copies of `normFieldLabel` and `SENSITIVE_FIELD_RE` must match the module (tests check this).
11. **Deterministic scoring**: `lib/matcher.js` never calls AI. Must-have skill caps: missing >=3 non-generic must-haves caps score at 55; missing >=1 caps at 75.
12. **Storage**: Everything lives in `chrome.storage.local` (`resume`, `profile`, `profileData`, `settings`, `currentJob`, `tailored`, `letters`, `history`, `tracker`, `accounts`, `photo`, `fieldMemory`).
13. **Release workflow**: `.github/workflows/release.yml` runs `node test/run.mjs` on pushes to `main` touching extension files and publishes a versioned zip.

## Verification
Run the Node test suite after every change:
```bash
node test/run.mjs
```
Check syntax of all extension JS files:
```bash
node --check background.js content/job-meta.js content/extract.js content/widget.js content/inline-ai.js sidepanel/sidepanel.js studio/studio.js lib/*.js
```
