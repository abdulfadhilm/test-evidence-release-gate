# Reference

This guide explains the CLI, Playwright reporter, CI examples and optional local API.

## CLI

Run commands from the repository root:

```bash
node app/cli.mjs <command>
```

Use `node app/cli.mjs --help` to see all commands. Add `--help` or `-h` to a command for its options.

### Commands

| Command | Purpose |
|---|---|
| `validate <report.json|->` | Validate an evidence report |
| `import-junit <input.xml|->` | Convert JUnit XML into an evidence report |
| `summary <report.json|->` | Show a run summary |
| `compare <baseline.json> <current.json|->` | Compare two runs |
| `check <current.json|->` | Evaluate a run against a release policy |
| `hash <report.json|->` | Calculate an evidence fingerprint |
| `verify-hash <report.json> <sha256>` | Verify a recorded fingerprint |

### Validate and summarize

Validate an evidence report:

```bash
node app/cli.mjs validate report.json
```

Write validation details as JSON:

```bash
node app/cli.mjs validate report.json --json validation.json
```

Summarize a report:

```bash
node app/cli.mjs summary run.json --json summary.json
```

Commands that accept JSON or XML input can use `-` to read from standard input. The `compare` command accepts only one standard-input input per invocation.

The `validate`, `summary`, `compare`, `check` and `hash` commands support `--json <file|->` for JSON output. Use `-` to write JSON to standard output. The JUnit importer uses `--output <file|->` instead.

### Import JUnit XML

```bash
node app/cli.mjs import-junit results.xml \
  --output run.json \
  --project-id app \
  --project web \
  --branch main \
  --commit-sha YOUR_COMMIT_SHA \
  --run-id YOUR_RUN_ID \
  --started-at YOUR_START_TIME \
  --completed-at YOUR_END_TIME
```

The eight required options are `--output`, `--project-id`, `--project`, `--branch`, `--commit-sha`, `--run-id`, `--started-at` and `--completed-at`.

Use ISO 8601 timestamps, the actual source commit SHA and a unique run ID.

The importer limits XML input to 10 MiB, nesting depth to 100 and XML nodes to 100,000. A run can contain at most 10,000 test cases. Retained failure and error text is limited to 4,096 characters. DOCTYPE and entity declarations are not supported. Some framework-specific JUnit extensions may not be supported.

Optional provenance fields are `--ci-provider`, `--repository`, `--repository-url`, `--workflow`, `--job`, `--run-url`, `--actor`, `--environment`, `--runner`, `--trigger` and `--run-number`.

Use `-` as the XML input to read from standard input, or use `--output -` to write the imported report to standard output.

For example:

```bash
cat results.xml | node app/cli.mjs import-junit - --output run.json --project-id app --project web --branch main --commit-sha YOUR_COMMIT_SHA --run-id YOUR_RUN_ID --started-at YOUR_START_TIME --completed-at YOUR_END_TIME
```

### Compare and check

Compare a baseline and current report:

```bash
node app/cli.mjs compare baseline.json current.json
```

The reports must belong to the same project and branch.

Evaluate a report:

```bash
node app/cli.mjs check current.json \
  --baseline baseline.json \
  --policy policy.json
```

The baseline and policy are optional. A trusted baseline is required when the policy checks for new failures. Without one, that check is inconclusive rather than passed.

### Hash and verify

Create a SHA-256 fingerprint:

```bash
node app/cli.mjs hash current.json
```

Write the fingerprint result as JSON:

```bash
node app/cli.mjs hash current.json --json fingerprint.json
```

Verify a report against a previously recorded fingerprint:

```bash
node app/cli.mjs verify-hash current.json YOUR_SHA256_FINGERPRINT
```

A fingerprint can help detect changes to a report. It is not a digital signature and does not prove who created the report or whether its source is trusted.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Release check passed |
| `1` | Release policy failed |
| `2` | Invalid command, input or configuration |
| `3` | Evidence is inconclusive |

An inconclusive result is not a pass.

CLI output files are created exclusively. If the destination already exists, choose another path.

## Evidence and architecture

The tool reads results produced by a test runner or CI pipeline. It does not execute tests.

```text
Test runner or CI
       |
       v
JUnit XML or Playwright results
       |
       v
Evidence validation
       |
       v
Summary and baseline comparison
       |
       v
Release policy
       |
       v
Decision, JSON report and exit code
```

Main components:

- `app/cli.mjs` handles commands and output.
- `packages/schema` defines and validates evidence.
- `packages/junit` imports JUnit XML.
- `packages/core` handles summaries, comparisons, policies and fingerprints.
- `packages/playwright-reporter` collects Playwright results and retry attempts.
- `app/server.mjs` and `app/service.mjs` provide the optional API and SQLite storage.

The current evidence schema is 2.1. Valid schema 2.0 reports are also accepted. Incomplete evidence is marked inconclusive. Reports must have matching project and branch identities to be compared.

Supported Node.js release lines are 22, 24 and 26. The minimum versions are 22.13.0, 24.0.0 and 26.0.0. The security patch floors used for this release are 22.24.0, 24.24.0 and 26.15.1. Use the latest available security updates.

The CLI works without a database. The optional API uses SQLite and listens on loopback.

## Playwright reporter

Add the package export to your Playwright configuration:

```ts
reporter: [
  ["list"],
  ["test-evidence-release-gate/playwright-reporter", {
    outputFile: "test-evidence-release-gate-results.json"
  }]
]
```

The `outputFile` option sets the report path. If omitted, the reporter uses `TEST_EVIDENCE_RELEASE_GATE_OUTPUT` or `test-evidence-release-gate-results.json`.

The reporter records each test's attempts, including retries. Playwright test IDs are SHA-256 hashes derived from the normalized project name, relative test-file path, title path and, when needed, an occurrence number to distinguish duplicate test definitions. This keeps identities stable when the same test runs again with the same identifying inputs.

### Uploading to the local API

Set both environment variables to enable uploads:

- `TEST_EVIDENCE_RELEASE_GATE_API_URL`
- `TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN`

Also set `TEST_EVIDENCE_RELEASE_GATE_PROJECT_ID` and commit and branch metadata. The reporter can use `TEST_EVIDENCE_RELEASE_GATE_COMMIT_SHA` and `TEST_EVIDENCE_RELEASE_GATE_BRANCH`, or the corresponding GitHub environment values `GITHUB_SHA` and `GITHUB_REF_NAME`.

The API URL must be an HTTPS origin. HTTP is accepted only for loopback development. Do not put credentials in the URL.

## CI integration

The examples are templates. They assume the CLI is available at `./test-evidence-release-gate` with its required package files and dependencies. Adapt the tool and report paths, test command and project metadata to your repository. The GitHub Actions example also expects JUnit output at `test-results/junit.xml`.

The example baseline at `baselines/main.json` must exist. Generate it from a trusted run on the target branch, review it and protect it from unintended changes. Baseline and current reports must have matching project and branch IDs. For pull or merge requests, use the target branch as the evidence branch. Never create or replace a trusted baseline from an unreviewed pull-request run.

Your test runner must produce JUnit XML even when tests fail. A passing evidence check must never turn a failed test command into a passing CI job.

### GitHub Actions

This example expects the tool in `./test-evidence-release-gate` and JUnit output at `test-results/junit.xml`.

```yaml
name: Test evidence

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1

      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 22
          cache: npm

      - run: npm ci

      - name: Record test start
        run: echo "TEST_STARTED_AT=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" >> "$GITHUB_ENV"

      - name: Run tests
        id: tests
        continue-on-error: true
        run: npm test

      - name: Import and check evidence
        if: always() && steps.tests.outcome != 'skipped'
        env:
          EVIDENCE_BRANCH: ${{ github.base_ref || github.ref_name }}
        run: |
          set -euo pipefail
          node ./test-evidence-release-gate/app/cli.mjs import-junit test-results/junit.xml \
            --output test-evidence-release-gate-results.json \
            --project-id storefront \
            --project chromium \
            --branch "$EVIDENCE_BRANCH" \
            --commit-sha "$GITHUB_SHA" \
            --run-id "${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}" \
            --started-at "$TEST_STARTED_AT" \
            --completed-at "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"

          node ./test-evidence-release-gate/app/cli.mjs check test-evidence-release-gate-results.json \
            --baseline baselines/main.json \
            --policy ./test-evidence-release-gate/examples/test-evidence-release-gate.policy.json

      - name: Preserve test failure
        if: steps.tests.outcome == 'failure'
        run: exit 1

      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: test-evidence
          path: test-evidence-release-gate-results.json
          if-no-files-found: ignore
```

Replace the sample project values and baseline path. If tests fail but still produce JUnit XML, the evidence step can run; the separate failure step keeps the job failed.

### GitLab CI

This example expects the tool in `./test-evidence-release-gate`.

```yaml
release_quality:
  image: node:22
  stage: test
  script:
    - npm ci
    - |
      set -e
      TEST_STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"

      set +e
      npm test
      TEST_EXIT_CODE=$?
      set -e

      EVIDENCE_EXIT_CODE=0
      node ./test-evidence-release-gate/app/cli.mjs import-junit test-results/junit.xml \
        --output test-evidence-release-gate-results.json \
        --project-id storefront \
        --project chromium \
        --branch "${CI_MERGE_REQUEST_TARGET_BRANCH_NAME:-$CI_COMMIT_REF_NAME}" \
        --commit-sha "$CI_COMMIT_SHA" \
        --run-id "$CI_PIPELINE_ID" \
        --started-at "$TEST_STARTED_AT" \
        --completed-at "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" \
        || EVIDENCE_EXIT_CODE=$?

      if [ "$EVIDENCE_EXIT_CODE" -eq 0 ]; then
        node ./test-evidence-release-gate/app/cli.mjs check test-evidence-release-gate-results.json \
          --baseline baselines/main.json \
          --policy ./test-evidence-release-gate/examples/test-evidence-release-gate.policy.json \
          || EVIDENCE_EXIT_CODE=$?
      fi

      if [ "$TEST_EXIT_CODE" -ne 0 ]; then
        exit "$TEST_EXIT_CODE"
      fi
      exit "$EVIDENCE_EXIT_CODE"
  artifacts:
    when: always
    paths:
      - test-evidence-release-gate-results.json
```

A failed test command remains a failed job, even if the evidence check passes.

### Jenkins

This example uses a Declarative Pipeline and expects the tool in `./test-evidence-release-gate`.

```groovy
pipeline {
  agent any

  stages {
    stage('Test') {
      steps {
        sh 'npm ci'
        script {
          env.TEST_STARTED_AT = sh(
            returnStdout: true,
            script: 'date -u +%Y-%m-%dT%H:%M:%S.000Z'
          ).trim()
        }
        sh 'npm test'
      }
    }
  }

  post {
    always {
      script {
        catchError(buildResult: 'FAILURE', stageResult: 'FAILURE') {
          sh '''
            node ./test-evidence-release-gate/app/cli.mjs import-junit test-results/junit.xml \
              --output test-evidence-release-gate-results.json \
              --project-id storefront \
              --project chromium \
              --branch "${CHANGE_TARGET:-$BRANCH_NAME}" \
              --commit-sha "$GIT_COMMIT" \
              --run-id "$BUILD_TAG" \
              --started-at "$TEST_STARTED_AT" \
              --completed-at "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"

            node ./test-evidence-release-gate/app/cli.mjs check test-evidence-release-gate-results.json \
              --baseline baselines/main.json \
              --policy ./test-evidence-release-gate/examples/test-evidence-release-gate.policy.json
          '''
        }
      }
      archiveArtifacts(
        artifacts: 'test-evidence-release-gate-results.json',
        allowEmptyArchive: true
      )
    }
  }
}
```

The `post` block runs after the test stage, including when it fails. Evidence-processing failures mark the build as failed.

### CI provenance and baselines

The tool recognises metadata from GitHub Actions, GitLab CI, Jenkins, CircleCI, Azure Pipelines and Buildkite. Local runs use `local` as the provider.

It does not copy arbitrary environment variables, tokens or job payloads. Repository and run URLs are stored only when they use HTTPS and contain no credentials, query strings or fragments.

Use a trusted baseline. For pull requests, use the target branch's baseline. A missing baseline must not produce a pass when the policy checks for new failures.

See the [examples folder](../examples/) for sample reports and the [release policy](../examples/test-evidence-release-gate.policy.json).

## Optional local API

The API listens on `127.0.0.1:4173` by default. It accepts only loopback bind addresses: `127.0.0.1`, `localhost` or `::1`.

Keep it on loopback. It is intended for one trusted operator, not public or multi-user use. Do not expose it to the internet or an untrusted network.

The API contract is in [openapi.yaml](../openapi.yaml).

### Start the API

Check Node.js and the project environment:

```bash
node --version
npm run doctor
```

Set `TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY` through an environment variable or secret manager, then start the API:

```bash
npm run api
```

The administrator key must contain 24 to 256 printable ASCII characters with no whitespace. Never put it in a tracked file.

The default database path is `data/test-evidence-release-gate.sqlite`. Set `TEST_EVIDENCE_RELEASE_GATE_DB_PATH` to use another path. Use `:memory:` for an in-memory database.

### Authentication

The administrator key manages projects and project credentials. Project credentials authenticate run operations.

Project credentials are generated randomly, stored as SHA-256 hashes and shown only when created or rotated. They can be revoked. Rotation invalidates the previous credential.

Send a project credential as a bearer token:

```http
Authorization: Bearer rp_<project-credential>
```

Save the credential securely when it is shown. It cannot be retrieved later.

### Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Check API availability |
| `POST` | `/api/test-evidence-release-gate/projects` | Create a project; administrator key required |
| `POST` | `/api/test-evidence-release-gate/projects/{projectId}/rotate` | Rotate a project credential; administrator key required |
| `DELETE` | `/api/test-evidence-release-gate/projects/{projectId}/credential` | Revoke a project credential; administrator key required |
| `POST` | `/api/test-evidence-release-gate/runs` | Submit evidence |
| `GET` | `/api/test-evidence-release-gate/runs` | List run history |
| `GET` | `/api/test-evidence-release-gate/runs/{runId}` | Retrieve a run |
| `DELETE` | `/api/test-evidence-release-gate/runs/{runId}` | Delete a run |
| `GET` | `/api/test-evidence-release-gate/runs/{runId}/summary` | Summarise a run |
| `GET` | `/api/test-evidence-release-gate/runs/{runId}/comparison` | Compare with the previous run on the same branch |
| `POST` | `/api/test-evidence-release-gate/runs/{runId}/evaluate` | Evaluate a release policy |

The health endpoint is public. Project creation and credential management require the administrator key. Run operations require a project credential.

### Run history and comparisons

The run-history endpoint accepts:

- `limit`: 1 to 100 records; defaults to 100.
- `before`: a run ID used as the pagination cursor.

Results are ordered by completion time, newest first. When another page is available, the response includes `nextCursor`.

Unknown or repeated query parameters, invalid limits and unknown cursors return HTTP 400. Submitting the same run ID twice returns a conflict.

The comparison endpoint uses the most recent earlier run for the same project and branch. If no earlier run exists, it returns `comparable: false` and `baselineRunId: null`. A missing current run returns HTTP 404.

A policy result can be `passed`, `failed` or `inconclusive`. If a policy checks for new failures but no earlier run exists, the result is inconclusive.

### Request limits and storage

- SQLite schema version: 4.
- General JSON request bodies are limited to 1 MiB.
- Run submissions are limited to 64 MiB.
- JSON requests must use `Content-Type: application/json`.
- Project credentials limit access to that project's runs.
- Invalid legacy evidence remains inconclusive.
- The API does not expose test-management endpoints.
- SHA-256 fingerprints are not digital signatures.

### Data protection and backups

Evidence may contain repository names, branch names, test titles, file paths, failure messages and CI metadata. Treat it as internal engineering data.

On POSIX systems, the API applies owner-only permissions (`0600`) to SQLite database, WAL and SHM files and uses a restrictive process umask (`077`) for new files. On Windows, restrict the parent database directory ACL to the intended operator.

Do not share the SQLite database, WAL or SHM files in public issues or support requests. These files may contain private run history and test evidence.

When backing up the database, stop the API cleanly first. Do not copy a database while it is being written to. Keep the database and any associated files protected and store backups outside the repository.

To back up the database:

1. Stop the API cleanly.
2. Back up the database while no process is writing to it.
3. Store the backup outside the repository and restrict access.
4. Test the upgrade on a copy first.
5. Check project and run counts, then inspect representative records.
6. Keep the original backup until the upgraded database has been used successfully.

This release does not provide automatic backups or managed recovery.

### If something goes wrong

If you suspect unauthorised access or corrupted data:

1. Stop the optional API.
2. Keep relevant logs and a protected copy of the database.
3. Do not publish secrets or private evidence.
4. Rotate affected project credentials and the administrator key.
5. Identify the affected version, time period, projects and evidence.
6. Reproduce the problem with sanitised data.
7. Add a regression test and record the fix and any action operators must take.

Support covers the CLI, evidence format, supported integrations and documented local API. It does not cover managed hosting, 24/7 support, customer data recovery, public multi-tenant deployments or contractual SLAs.

## Troubleshooting

When reporting a problem, include the command, tool and Node.js versions, exit code and relevant run metadata. Do not include credentials or private evidence.

Keep stderr separate from JSON output on stdout. Use small, sanitised fixtures when reproducing a problem.

## Contributing

Before submitting a change:

1. Check the implementation and related documentation.
2. Keep the change focused.
3. Add or update tests when behaviour changes.
4. Update relevant examples and documentation.
5. Run the applicable checks.

Describe the problem, the change, verification performed and any compatibility or security impact. Do not include credentials or private evidence.

Keep package metadata, the lockfile, SBOM and documentation in sync. Changes to evidence formats, test identity, baseline trust, release decisions, authentication or persistence need regression tests.

## Release maintenance

Before a release:

1. Review the changes.
2. Run the applicable tests and package checks.
3. Review dependency updates and regenerate the SBOM when needed.
4. Check the documentation.
5. Verify release files and supported Node.js versions.
6. Record known limitations.

Only describe a version as released after publishing it.
