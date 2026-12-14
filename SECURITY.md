# Security policy

InTabPDF processes your files locally on your device with no automatic uploads. If you find something that weakens this guarantee, or any other security issue, please report it privately first.

## How to report

Do not open a public GitHub issue for security vulnerabilities. This repository is public, so issue details are visible to everyone.

### GitHub private reporting (preferred)

1. Open the **Security** tab of this repository.
2. Click **Report a vulnerability**.
3. Include reproduction steps, affected platform/version, and impact.

### Email

Email **intabtools@gmail.com** with `Security` in the subject line. Do not share exploit details publicly while a fix is pending.

## What is in scope

- Any code or dependency that transmits user files, filenames, or document text without explicit user action
- Tracking, analytics, or unapproved third-party network scripts
- Weakening the Web `Content-Security-Policy` or Electron security settings (`contextIsolation`, `sandbox`, `webSecurity`, `nodeIntegration`)
- Crafted PDFs causing crashes or unintended code execution
- Unapproved Android permissions (especially `INTERNET`) or plugins making outbound network requests
- Exposed keystores, signing keys, passwords, or CI secrets
- Known vulnerabilities in bundled dependencies (such as `pdfjs-dist`, `pdf-lib`, Electron, Capacitor, or OpenCV)

For general privacy policy questions that do not expose user data, open a normal issue with the `privacy` label and check [docs/privacy.md](docs/privacy.md).

## What to expect

We are a small student-led open-source team. We aim to reply within 7 days, resolve confirmed issues promptly, and publish clear advisories once patched. Please allow time to fix and release an update before public disclosure.

## Official distribution channels

Use these official sources.

- **Web App:** [https://intabpdf.pages.dev](https://intabpdf.pages.dev)
- **GitHub Releases:** [https://github.com/intabtools/intabpdf/releases](https://github.com/intabtools/intabpdf/releases)

The release workflow attaches checksums and a detached signature after packaging. [Verify downloads](docs/platforms.md#verify-a-download) before installation.

Report unofficial mirrors or impersonating packages through the same private channels above.

## Supported versions

Only the latest released version is supported. Please update to the latest release.
