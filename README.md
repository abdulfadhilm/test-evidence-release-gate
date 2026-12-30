# Test Evidence Release Gate

Test Evidence Release Gate is a local-first release assurance CLI for JUnit XML and Playwright test evidence.

It validates test results, compares runs against a trusted baseline, and evaluates deterministic release policies before a release.

It works with existing test runners and CI pipelines. It does not execute tests or replace your test runner.

## What it does

- Imports and validates JUnit XML.
- Collects Playwright results, including retry attempts.
- Gives tests stable identities.
- Compares current results with a baseline.
- Identifies new, persistent and recovered failures.
- Evaluates release policies.
- Produces JSON evidence and SHA-256 fingerprints.
- Provides an optional local API for authenticated uploads and run history.

## Requirements

Node.js 22, 24 or 26. Use a supported release with the latest security updates.

## Install

Clone the repository and install its dependencies:

```bash
git clone https://github.com/abdulfadhilm/test-evidence-release-gate.git
cd test-evidence-release-gate
npm ci
```

Check your environment and view the available commands:

```bash
npm run doctor
node app/cli.mjs --help
```

To use the package from another project after the repository is available:

```bash
npm install git+https://github.com/abdulfadhilm/test-evidence-release-gate.git
```

The installation exposes the CLI, Playwright reporter and schema exports through the package.

## Import JUnit results

First, configure your test runner to create a JUnit XML report. Then import it:

```bash
node app/cli.mjs import-junit test-results/junit.xml \
  --output run.json \
  --project-id app \
  --project web \
  --branch main \
  --commit-sha YOUR_COMMIT_SHA \
  --run-id YOUR_RUN_ID \
  --started-at YOUR_START_TIME \
  --completed-at YOUR_END_TIME
```

Use the actual commit SHA, a unique run ID and ISO 8601 timestamps. The import command requires all eight metadata options shown in the example.

## Validate and check a release

Validate the report:

```bash
node app/cli.mjs validate run.json
```

Evaluate it against a trusted baseline and release policy:

```bash
node app/cli.mjs check run.json \
  --baseline baseline.json \
  --policy examples/test-evidence-release-gate.policy.json
```

The baseline must belong to the same project and branch. Use a baseline you trust; a missing baseline makes a policy that checks for new failures inconclusive.

The policy and reports in `examples/` are demonstration files. Review them before using any example as a release input.

CLI JSON output files are created without overwriting existing files. Choose a new output path for each run.

## Playwright

Add the reporter to your Playwright configuration:

```ts
reporter: [
  ["list"],
  ["test-evidence-release-gate/playwright-reporter", {
    outputFile: "test-evidence-release-gate-results.json"
  }]
]
```

The reporter records test results and retry attempts. Playwright is optional; you can use the JUnit importer without it.

For API uploads, configure both `TEST_EVIDENCE_RELEASE_GATE_API_URL` and `TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN`. You must also set the project ID and commit and branch metadata. See the [reference guide](docs/REFERENCE.md#playwright-reporter).

## CI

Examples for GitHub Actions, GitLab CI and Jenkins are in the [CI integration guide](docs/REFERENCE.md#ci-integration). They are templates: adapt the paths, test command, project metadata and trusted baseline to your repository.

## Optional local API

The API accepts authenticated evidence uploads and stores run history in SQLite. It listens on `127.0.0.1:4173` by default and is intended for one trusted operator.

Keep it on loopback. Do not expose it to the internet or an untrusted network. The CLI does not need the API or a database.

See the [API reference](docs/REFERENCE.md#optional-local-api) and [OpenAPI specification](openapi.yaml).

## Technology stack

- **Node.js and JavaScript (ES modules):** CLI and optional API runtime.
- **TypeScript:** Type definitions and type checking.
- **Playwright:** Browser test-result collection.
- **SQLite:** Optional local API run-history storage.
- **JUnit XML and JSON:** Test evidence input and output formats.

## Development checks

```bash
npm test
npm run doctor
npm run verify:package
npm run sbom
```

## Documentation

- [Command, CI and API reference](docs/REFERENCE.md)
- [Security policy and vulnerability reporting](SECURITY.md)

## Contributing

Contributions are welcome. Review the [contribution guidelines](docs/REFERENCE.md#contributing) before submitting a change.

## Support

For usage questions, reproducible bugs and feature discussions, use the [GitHub issue tracker](https://github.com/abdulfadhilm/test-evidence-release-gate/issues).

When reporting a problem, include your Node.js version, operating system, command used and relevant error output. Remove credentials, private repository details and sensitive test evidence before sharing.

For security vulnerabilities, follow the private reporting guidance in [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE)
