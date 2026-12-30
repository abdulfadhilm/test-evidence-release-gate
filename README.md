# Test Evidence Release Gate

Test runners produce reports, but understanding whether the results represent new failures, known problems or recovered tests can be difficult when preparing a release.

Test Evidence Release Gate is an open-source, local-first release assurance CLI for JUnit XML and Playwright test evidence.

It validates test results, compares runs against a trusted baseline, and evaluates deterministic release policies before a release.

It works with existing test runners and CI pipelines. It does not execute tests or replace your test runner.

## Features

- Import and validate JUnit XML.
- Collect Playwright results, including retries.
- Compare runs and identify new, persistent and recovered failures.
- Apply release policies and produce JSON evidence.
- Create SHA-256 fingerprints.
- Optionally store run history through a local API.

## Requirements

Node.js 22, 24 or 26. Use a supported version with current security updates.

## Install

```bash
git clone https://github.com/abdulfadhilm/test-evidence-release-gate.git
cd test-evidence-release-gate
npm ci
```

Check the setup and available commands:

```bash
npm run doctor
node app/cli.mjs --help
```

To install it in another project:

```bash
npm install git+https://github.com/abdulfadhilm/test-evidence-release-gate.git#v1.0.0
```

## Quick start

Configure your test runner to write a JUnit XML report, then import it:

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

Validate the report and check it against a baseline:

```bash
node app/cli.mjs validate run.json

node app/cli.mjs check run.json \
  --baseline baseline.json \
  --policy examples/test-evidence-release-gate.policy.json
```

Use a trusted baseline from the same project and branch. If a policy checks for new failures and no baseline is available, the result is inconclusive.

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

The reporter is optional. JUnit import works without Playwright. See the [Playwright and API setup](docs/REFERENCE.md#playwright-reporter).

## Tech Stack

- **Node.js:** Runs the CLI, optional API and core functionality.
- **JavaScript (ES Modules):** Main implementation language.
- **TypeScript:** Provides type definitions and static type checking.
- **Playwright:** Collects browser test results through the custom reporter and supports integration testing.
- **SQLite:** Stores local run history for the optional API using Node.js's built-in SQLite API.
- **npm:** Manages dependencies, scripts, package verification and SBOM generation.
- **OpenAPI 3.1:** Documents the optional local API.

**Evidence formats and standards**

- **JUnit XML:** Imports test results from compatible test runners.
- **JSON:** Used for evidence reports, release policies and API data.
- **SHA-256:** Generates evidence and release-decision fingerprints.
- **CycloneDX:** Defines the format of the project's Software Bill of Materials (SBOM).

## Documentation

- [CLI, integrations and API reference](docs/REFERENCE.md)
- [Security policy](SECURITY.md)
- [OpenAPI specification](openapi.yaml)

## Contributing and support

Before changing the project, read the [contribution guide](docs/REFERENCE.md#contributing). For usage questions and reproducible bugs, use the [GitHub issue tracker](https://github.com/abdulfadhilm/test-evidence-release-gate/issues).

Do not post credentials, private test reports or other sensitive data in public issues. Report security problems using the private process in [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE)
