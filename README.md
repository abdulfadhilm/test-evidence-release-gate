# Test Evidence Release Gate

A local-first command-line tool for validating JUnit XML and Playwright test evidence, comparing results with a baseline, and evaluating deterministic release policies.

It evaluates evidence produced by existing test runners and CI pipelines. It does not execute tests or replace your test runner.

Test Evidence Release Gate imports JUnit XML, collects Playwright results, compares test runs and generates JSON evidence with a release decision.

## Features

- Import and validate JUnit XML reports.
- Collect Playwright results, including retry history.
- Assign stable IDs to tests.
- Compare test results against a baseline.
- Track new, ongoing and recovered failures.
- Evaluate release policies.
- Generate JSON evidence with SHA-256 fingerprints.
- Optionally store evidence and run history through a local API.

## Requirements

Node.js 22, 24 or 26. Use a supported release with the latest security updates.

## Quick start

Install dependencies and check your environment:

```bash
npm ci
npm run doctor
node app/cli.mjs --help
```

## Import test results

Import a JUnit XML report:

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

## Validate a report

```bash
node app/cli.mjs validate examples/reports/current.json
```

## Check a release

Compare a report against a baseline and release policy:

```bash
node app/cli.mjs check examples/reports/current.json \
  --baseline examples/reports/baseline.json \
  --policy examples/test-evidence-release-gate.policy.json
```

The sample check is expected to fail because it contains a failed test.

JSON output files are created exclusively. Choose a new output path for each run because existing files are not overwritten.

## Install in another project

Install the package directly from GitHub in the project that will use it:

```bash
npm install git+https://github.com/abdulfadhilm/test-evidence-release-gate.git
```

This installs the package from its GitHub repository and makes the CLI, Playwright reporter and schema exports available to the consuming project.

## Playwright integration

Add the reporter to your Playwright configuration:

```ts
reporter: [
  ["list"],
  ["test-evidence-release-gate/playwright-reporter", {
    outputFile: "test-evidence-release-gate-results.json"
  }]
]
```

The reporter collects test results, including failed and recovered retries.

Playwright is optional. JUnit XML import works independently.

## CI integration

Run the CLI after your tests generate JUnit XML.

Examples for GitHub Actions, GitLab CI and Jenkins are available in the [CI reference](docs/REFERENCE.md#ci-integration).

## Optional local API

The API accepts authenticated evidence uploads and stores run history in SQLite.

By default, it listens on `127.0.0.1:4173` and is intended for one trusted operator. Do not expose it to untrusted networks.

The CLI works without the API or a database.

See the [API reference](docs/REFERENCE.md#optional-local-api) for setup and endpoint details.

## Tech stack

- **Node.js** - Runs the CLI and optional local API.
- **JavaScript (ES Modules)** - Builds the core application.
- **TypeScript** - Provides type definitions and type checking.
- **npm** - Manages dependencies and project scripts.
- **Playwright** - Collects browser test results through a custom reporter.
- **SQLite** - Stores run history for the optional local API.

### Formats and Standards

- **JUnit XML** - Imports test results from supported test runners.
- **JSON** - Stores test evidence and release decisions.
- **SHA-256** - Generates fingerprints to help detect changes in test evidence.
- **OpenAPI 3.1** - Documents the optional local API.

## Development

Run the project's checks:

```bash
npm test
npm run doctor
npm run verify:package
npm run sbom
```

## Documentation

- [Reference and CI examples](docs/REFERENCE.md)
- [Security policy](SECURITY.md)

## License

[Apache-2.0](LICENSE)

## Contributing

See the [reference guide](docs/REFERENCE.md) for contribution and maintenance guidance.

## Support

For usage, troubleshooting and support scope, see the [reference guide](docs/REFERENCE.md).

For security vulnerabilities, follow [SECURITY.md](SECURITY.md).
