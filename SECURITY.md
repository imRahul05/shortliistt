# Security Policy

## Security & Privacy Architecture

Shortlist is built to be **100% local and zero-backend**:
- All user data (resume, profile, tailored drafts, cover letters, application tracker, optional saved logins) is stored exclusively in `chrome.storage.local` on the user's device.
- There is no Shortlist server, no telemetry, and no third-party AI API key. Optional AI runs on-device via Chrome's built-in Gemini Nano APIs.
- Data only leaves the browser when the user submits an application to a job site or explicitly triggers the optional public GitHub profile import.

Because Shortlist operates with `<all_urls>` host permissions and injects content/autofill scripts into job pages, we take security and privacy reports seriously.

---

## Supported Versions

Security fixes are released on the latest `v1.0.x` build from `main`:

| Version | Supported |
| --- | --- |
| Latest (`v1.0.x`) | ✅ Yes |
| Older `v1.0.x` releases | ❌ No — please update to the [latest release](https://github.com/imRahul05/shortliistt/releases/latest) |

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, pull requests, or discussions.**

Instead, report them privately using **GitHub Private Vulnerability Reporting**:

1. Go to the [Security Advisories](https://github.com/imRahul05/shortliistt/security/advisories) tab of this repository.
2. Click **Report a vulnerability**.
3. Provide as much detail as possible:
   - Affected component (`content/extract.js`, `content/widget.js`, `lib/autofill.js`, `studio/`, `sidepanel/`, `background.js`, or `website/`).
   - Shortlist version and Chrome version.
   - Step-by-step reproduction steps or a minimal proof of concept.
   - Potential impact (e.g., XSS in Shadow DOM / Studio render, unintended credential autofill on non-matching origins, unauthorized data exposure, prototype pollution).

### What to Expect
- **Acknowledgement:** Within **72 hours** of your report.
- **Triage & Assessment:** Within **7 days**, we will confirm whether the issue is reproducible and share an expected fix timeline.
- **Fix & Disclosure:** Once patched and released, we will credit you in the security advisory and [`CHANGELOG.md`](CHANGELOG.md) (unless you prefer to remain anonymous).

---

## Scope Notes

### In Scope
- Cross-site scripting (XSS) or HTML injection in the floating widget, Side Panel, or Resume Studio (e.g., via untrusted job descriptions or uploaded PDF/DOCX resumes).
- Autofill leaking credentials or personal data to unintended origins, frames, or non-application pages.
- Privilege escalation or unsafe message passing between content scripts and the background service worker.
- Unexpected outbound network requests from the extension.

### Out of Scope
- Physical/local access to a user's unlocked Chrome profile (`chrome.storage.local` is stored locally by Chrome and is not encrypted at rest by the extension, as documented in our [Privacy Policy](https://shortliistt.vercel.app/privacy)).
- Vulnerabilities inside Chrome's built-in Gemini Nano runtime itself (report those to the [Chrome Vulnerability Reward Program](https://bughunters.google.com/)).
