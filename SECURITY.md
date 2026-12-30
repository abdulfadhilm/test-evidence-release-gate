# Security Policy

Security reports are welcome. Please keep suspected vulnerabilities private until they have been reviewed.

## Scope

The CLI runs locally. The optional API listens on loopback and is intended for one trusted operator. It is not a public or multi-user service. Do not expose it to the internet, shared networks or public reverse proxies.

The project metadata identifies the current release as `1.0.0`. No separate version support window is published. Supported Node.js release lines are 22, 24 and 26; use current security updates.

## Protect credentials

- Store CI tokens in your CI provider's secret store.
- Set `TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY` through an environment variable or secret manager.
- Keep project credentials out of source control, logs and issue reports.
- Save a project credential when it is created or rotated; it cannot be retrieved later.
- Rotate credentials that may have been exposed.

The administrator key manages projects and project credentials. Project credentials authorize run operations.

## Protect test data

Reports can contain repository and branch names, test titles, file paths, failure messages and CI metadata. Review reports, logs, traces, screenshots and SQLite files before sharing them.

Keep the API database directory private. On Windows, restrict its directory permissions to the intended operator. Do not attach raw database files or private evidence to public issues.

## Fingerprints and dependencies

SHA-256 fingerprints help detect changes to evidence. They are not digital signatures and do not prove who created a report or whether its source is trusted.

Review dependency updates before merging. Keep `package-lock.json` and the CycloneDX SBOM in sync; regenerate the SBOM with `npm run sbom`. CI runs `npm audit --audit-level=high` on Ubuntu with Node.js 26. Neither an audit nor an SBOM guarantees that the project is free of vulnerabilities.

## Report a vulnerability

Do not open a public issue containing vulnerability details, exploit steps, credentials or private evidence.

Use GitHub's private vulnerability reporting or a private security advisory for this repository, when available. If neither option is available, contact the maintainer through a verified private channel.

Include the affected version, potential impact and clear reproduction steps. Remove secrets, personal information and private test data. Please allow time for review and remediation before disclosing technical details. No fixed response or remediation time is promised.
