# Security Policy

Test Evidence Release Gate is a local-first tool. The CLI runs on your machine. The optional API listens on loopback by default and is intended for one trusted operator.

Do not expose the API to the internet, shared networks or public reverse proxies. It is not designed for public or multi-user use.

## Supported versions

The package metadata currently identifies version `1.0.0`. A separate version support window has not been published yet. Use Node.js 22, 24 or 26 with the latest security updates.

## Credentials

Keep administrator keys, project credentials and CI tokens out of source control, logs and public issue reports.

- Store CI tokens in your CI provider's secret store.
- Set `TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY` through an environment variable or secret manager.
- Keep project credentials private.
- Save a project credential when it is created or rotated; the plain value is not shown again.
- Rotate a credential if it may have been exposed.

The administrator key manages projects and project credentials. Project credentials authenticate run operations.

## Test evidence and local data

Reports may contain repository names, branch names, test titles, file paths, failure messages and CI details.

Review reports, traces, screenshots, logs and SQLite files before sharing them. Remove secrets and private information. Do not attach raw databases or private evidence to public issues.

The optional API stores run history in a local SQLite database. Restrict access to its data directory, especially on shared Windows machines.

## Evidence fingerprints

The project uses canonical JSON and SHA-256 fingerprints to help detect changes.

A fingerprint is not a digital signature. It does not prove who created a report or whether the report came from a trusted source.

## Dependencies

Review dependency updates before merging them. Keep `package-lock.json` and the generated SBOM in sync.

A passing dependency audit does not guarantee that the project has no security issues.
The CI workflow runs `npm audit --audit-level=high` on Ubuntu with Node.js 26. Run `npm run sbom` to regenerate the project's CycloneDX software bill of materials. Review dependency and SBOM changes together. Neither an audit nor an SBOM guarantees that the project is free of vulnerabilities.

## Report a vulnerability

Please do not publish vulnerability details, exploit steps, credentials or private evidence in a public issue.

Use GitHub's private vulnerability reporting or a private security advisory for this repository when that feature is available. If private reporting is unavailable, contact the maintainer through a verified private channel.

Include the affected version, the potential impact and clear reproduction steps. Use a small example with secrets, personal information and private test data removed.

Please allow time for the issue to be reviewed and fixed before sharing technical details publicly. No fixed response or remediation time is promised.
