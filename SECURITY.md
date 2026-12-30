# Security

The CLI runs locally. The optional API listens on `127.0.0.1` by default and is intended for use by one trusted operator on the same machine.

Do not expose the API to the internet, a shared network or a public reverse proxy. It is not designed for public or multi-user use.

## Credentials

Keep administrator keys, project credentials and CI tokens out of source control, logs and issue reports.

- Store CI tokens in your CI provider's secret store.
- Set `TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY` as an environment variable or through a secret manager.
- Keep project credentials private. They are shown only when created or rotated.
- Rotate a credential if you think it may have been exposed.

The administrator key is used to create, rotate and revoke project credentials. Project credentials are used to authenticate run operations.

## Test evidence

Reports may contain repository and branch names, test titles, file paths, failure messages and CI details.

Review reports, traces, screenshots, logs and SQLite files before sharing them. Remove secrets and private information. Do not attach raw databases or private evidence to public issues.

## Evidence fingerprints

The project uses canonical JSON and SHA-256 fingerprints to detect changes.

A fingerprint is not a digital signature. It does not prove who created a report or whether the report came from a trusted source.

## Dependencies

Review dependency updates before merging them.

Keep `package-lock.json` and the generated SBOM in sync. A passing dependency audit does not guarantee that the project has no security issues.

## Report a vulnerability

Do not publish exploit details, credentials or private evidence in a public issue.

Include the affected version, impact and steps to reproduce the issue. Use a small example with all secrets and personal information removed.
