# Reference

The CLI is the main interface to the tool. This guide explains how it works, how to use it in CI and how to run the optional local API.
## CLI commands

Run commands from the project root with:

```bash
node app/cli.mjs <command>
```

Use `node app/cli.mjs --help` for the command overview. Use `--help` or `-h` after an individual command for its command-specific help.

### validate

Validate an existing evidence report:

```bash
node app/cli.mjs validate report.json
```

Optional output:

```bash
node app/cli.mjs validate report.json --json validation.json
```

### import-junit

Convert JUnit XML into a validated evidence report:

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

The eight options shown are required: `--output`, `--project-id`, `--project`, `--branch`, `--commit-sha`, `--run-id`, `--started-at` and `--completed-at`.

Timestamps must use ISO 8601. Optional provenance fields are `--ci-provider`, `--repository`, `--repository-url`, `--workflow`, `--job`, `--run-url`, `--actor`, `--environment`, `--runner`, `--trigger` and `--run-number`.

Use `-` as the XML input to read from standard input, or use `--output -` to write the report to standard output.

### summary

Summarise an evidence report:

```bash
node app/cli.mjs summary run.json
```

Use `--json <file|->` to write the summary as JSON.

### compare

Compare a baseline report with a current report:

```bash
node app/cli.mjs compare baseline.json current.json
```

The reports must belong to the same project and branch. The current report can be read from standard input using `-`.

### check

Evaluate a report against a release policy:

```bash
node app/cli.mjs check current.json \
  --baseline baseline.json \
  --policy policy.json
```

`--baseline` and `--policy` are optional CLI arguments. Supply a trusted baseline when the policy evaluates new failures. Use `--json <file|->` to write the complete evaluation result as JSON.

### hash

Calculate a SHA-256 fingerprint for a validated evidence report:

```bash
node app/cli.mjs hash current.json
```

Use `--json <file|->` for JSON output.

### verify-hash

Verify a report against a previously recorded SHA-256 fingerprint:

```bash
node app/cli.mjs verify-hash current.json YOUR_SHA256_FINGERPRINT
```

### Standard input and output

Commands that accept JSON or XML input can use `-` where supported to read from standard input. JSON output options accept a file path or `-` for standard output.

Output files are created exclusively. Existing files are not overwritten. Choose a new output path for each run.

### Exit codes

| Exit code | Meaning |
|---|---|
| `0` | Evidence passed the release check. |
| `1` | Release policy failed. |
| `2` | Invalid command, input or configuration. |
| `3` | Evidence is inconclusive. |

A release decision of inconclusive is not a passing decision.

## Architecture

The CLI reads results produced by your test runner or CI pipeline.

```text
Test runner or CI
       |
       v
JUnit XML or Playwright results
       |
       v
Validate evidence
       |
       v
Summarise and compare with a baseline
       |
       v
Evaluate the release policy
       |
       v
Decision, JSON report and exit code
```

The tool does not run tests or replace your test runner or CI system.

Main components:

- `app/cli.mjs` handles CLI commands and output.
- `packages/schema` defines and validates the evidence format.
- `packages/junit` imports JUnit XML.
- `packages/core` handles summaries, comparisons, policies and fingerprints.
- `packages/playwright-reporter` collects Playwright results and retry history.
- `app/server.mjs` and `app/service.mjs` provide the optional API and storage.

The current evidence schema is 2.1. The CLI also accepts valid reports using schema 2.0. Reports can only be compared when their project and branch IDs match. Incomplete evidence is marked inconclusive, never passed.

The JUnit importer supports the formats covered by the test suite. It limits input size, nesting depth, element count and retained failure text. Some framework-specific JUnit extensions may not be supported.

The supported Node.js release lines are 22, 24 and 26. The minimum versions are 22.13.0, 24.0.0 and 26.0.0, respectively. The minimum security patch versions for this release are 22.24.0, 24.24.0 and 26.15.1. Use a release that includes the latest available security updates.

The CLI works without a database. The optional API uses SQLite and listens on loopback. It is intended for one trusted operator, not for public or multi-user use.

### Playwright test identity

Playwright test IDs are SHA-256 hashes derived from the normalized project name, relative test-file path, title path and, when needed, an occurrence number to distinguish duplicate test definitions. This keeps identities stable when the same test runs again with the same identifying inputs.
## CI integration

Run the CLI after your test runner generates JUnit XML. Adapt the file paths, test command and baseline to match your repository.

JSON output files are created exclusively. Existing files are not overwritten, so use a new output path for each run.

Each example uses `baselines/main.json` as its baseline. For pull or merge requests, set the evidence branch to the baseline target branch. The baseline and current report must use the same project ID and branch.

### GitHub Actions

This example expects the tool at `./test-evidence-release-gate` and JUnit output at `test-results/junit.xml`.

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
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm

      - run: npm ci

      - name: Record test start time
        run: echo "TEST_STARTED_AT=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" >> "$GITHUB_ENV"

      - name: Run tests
        run: npm test

      - name: Import and check evidence
        if: always()
        run: |
          node ./test-evidence-release-gate/app/cli.mjs import-junit test-results/junit.xml \
            --output test-evidence-release-gate-results.json \
            --project-id storefront \
            --project chromium \
            --branch "${GITHUB_BASE_REF:-$GITHUB_REF_NAME}" \
            --commit-sha "$GITHUB_SHA" \
            --run-id "${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}" \
            --started-at "$TEST_STARTED_AT" \
            --completed-at "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"

          node ./test-evidence-release-gate/app/cli.mjs check test-evidence-release-gate-results.json \
            --baseline baselines/main.json \
            --policy ./test-evidence-release-gate/examples/test-evidence-release-gate.policy.json

      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: test-evidence-release-gate-evidence
          path: test-evidence-release-gate-results.json
          if-no-files-found: ignore
```

The workflow records the start time before running the tests. It also runs the evidence step if the test step fails.

The example requires the test runner to generate JUnit XML even when tests fail. Configure your test runner accordingly.

### GitLab CI

This example expects the tool at `./test-evidence-release-gate`.

```yaml
release_quality:
  image: node:22
  stage: test
  script:
    - |
      npm ci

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

The job preserves the test command's exit code and still attempts to generate evidence if the tests fail. A passing evidence check cannot make a failed test run pass.

GitLab uploads the report even if the job fails, provided the report was created.

### Jenkins

This example uses a Jenkins Declarative Pipeline and expects the tool at `./test-evidence-release-gate`.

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

The pipeline records the start time before running tests. The `post` block runs even if the test stage fails.

`catchError` marks the build as failed when evidence processing fails. It still allows the artifact archival step to run.

### CI provenance

The JUnit importer and Playwright reporter collect selected, non-secret metadata from these CI providers:

- GitHub Actions
- GitLab CI
- Jenkins
- CircleCI
- Azure Pipelines
- Buildkite

Local runs use the `local` provider value.

The tool records only selected fields. It does not copy arbitrary environment variables, tokens or job payloads. Repository and run URLs are stored only if they use HTTPS and contain no credentials, query strings or fragments.

### Baselines

Use a trusted baseline and protect it from unintended changes.

For a pull request, use the baseline from its target branch. The project and branch IDs must match between the baseline and current run.

If the policy checks for new failures, a missing or untrusted baseline must not result in a pass.

See the [examples folder](../examples/) for sample reports and the [sample release policy](../examples/test-evidence-release-gate.policy.json).

## Optional local API

By default, the API listens on `127.0.0.1:4173`. Keep it on loopback and do not expose it to untrusted networks.

The API contract is also available in [`openapi.yaml`](../openapi.yaml).

### Authentication

Use the administrator bearer key to create projects and manage credentials. Set it through the `TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY` environment variable. The key must contain 24 to 256 printable ASCII characters and no whitespace.

Project run operations use a project bearer credential:

```http
Authorization: Bearer rp_<project-credential>
```

The API generates project credentials randomly and stores their SHA-256 hashes. It shows the plain credential only when it is created or rotated. Save it securely because you cannot view it again.

Rotating a credential invalidates the old one. Revoking it removes the project's access.

Use the administrator key to manage project credentials. Run operations still require the project credential.

### Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Check whether the API is available |
| POST | `/api/test-evidence-release-gate/projects` | Create a project |
| POST | `/api/test-evidence-release-gate/projects/{projectId}/rotate` | Rotate a project credential |
| DELETE | `/api/test-evidence-release-gate/projects/{projectId}/credential` | Revoke a project credential |
| POST | `/api/test-evidence-release-gate/runs` | Submit test evidence |
| GET | `/api/test-evidence-release-gate/runs` | List run history |
| GET | `/api/test-evidence-release-gate/runs/{runId}` | Get a run |
| DELETE | `/api/test-evidence-release-gate/runs/{runId}` | Delete a run |
| GET | `/api/test-evidence-release-gate/runs/{runId}/summary` | Get a run summary |
| GET | `/api/test-evidence-release-gate/runs/{runId}/comparison` | Compare a run with an earlier run |
| POST | `/api/test-evidence-release-gate/runs/{runId}/evaluate` | Check a run against a release policy |

`GET /api/health` is public. Project creation and credential management use the administrator key. Run operations use the project credential.

### Run history and comparisons

The run-history endpoint supports these query parameters:

- `limit`: number of records, from 1 to 100. The default is 100.
- `before`: run ID used as the pagination cursor.

The API returns HTTP 400 for unknown or repeated parameters, invalid limits and unknown cursors. Results are ordered by completion time, newest first. If another page is available, the response includes `nextCursor`. Pass that value as the next `before` parameter.

The API validates each run before storing it. A project cannot submit the same run ID more than once. A duplicate submission returns a conflict.

The API compares a run with the most recent earlier run for the same project and branch. If no earlier run exists, it returns HTTP 200 with `comparable: false` and `baselineRunId: null`. It returns HTTP 404 if the requested current run does not exist.

A release policy returns `passed`, `failed` or `inconclusive`. If it checks for new failures and there is no earlier run to compare, the result is inconclusive.

### Storage and limits

- SQLite schema version: 4.
- JSON request bodies: 1 MiB by default.
- Run submission bodies: 64 MiB.
- JSON requests must use `Content-Type: application/json`.
- Project credentials limit access to that project's runs.
- Invalid legacy evidence remains inconclusive.
- The API does not provide test-management endpoints.
- Evidence fingerprints use canonical JSON and SHA-256. They are not digital signatures.

## Operating the optional API

### Start-up checks

Before starting the API, check the Node.js version and CLI:

```bash
node --version
npm run doctor
node app/cli.mjs --help
```

Start the API only if you need reporter uploads or local run history. Set `TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY` as an environment variable or through a secret manager. It must contain 24 to 256 printable ASCII characters and no whitespace. Never store it in a tracked file.

The repository includes start-up scripts for supported environments. They check the Node.js version, validate the administrator key and start the local API. If the key is missing, they prompt for it. In CI, use a protected environment variable instead of an interactive prompt.

### Diagnostics

When reporting a problem, provide:

- The exact command.
- The tool version and Node.js version.
- The exit code.
- The run ID, project ID, branch and commit, when available.

Keep stderr separate from JSON output on stdout in CI logs. Use a small, sanitised test fixture to reproduce the problem.

Do not publish raw evidence, traces, screenshots or database files until you have checked them for secrets and private information.

### Data protection

Evidence can contain repository and branch names, test titles, file paths, failure messages and CI metadata. Treat this information as internal engineering data.

On POSIX systems, the API sets owner-only permissions (`0600`) on SQLite database, WAL and SHM files. It also uses a restrictive process umask for new files. On Windows, make sure the parent directory ACL allows access only to the intended operator.

Do not attach the SQLite database or its WAL/SHM files to public support requests.

### Back up and restore

The operator is responsible for managing the local SQLite database. Before an upgrade or migration test:

1. Stop the API cleanly.
2. Back up the database while no process is writing to it.
3. Store the backup outside the repository and restrict access.
4. Test the upgrade on a copy first.
5. Check project and run counts, then inspect representative records.
6. Keep the original backup until the upgraded database has been used successfully.

This release does not provide automatic backups or a managed recovery service.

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

## Contributing

Contributions should keep the project local-first, CLI-first and
focused on reliable test evidence and deterministic release decisions.

Before proposing a change:

1. Check the existing documentation and implementation to understand
   the behaviour being changed.
2. Keep changes focused and avoid unrelated dependencies or features.
3. Add or update tests when behaviour changes.
4. Update the relevant documentation and examples when commands,
   options, formats or behaviour change.
5. Run the applicable checks before submitting the change.

For a contribution, describe the problem, the intended change,
the verification performed and any compatibility or security
implications. Include reproducible steps and sanitised examples
when reporting defects. Never include credentials, private test
evidence or unredacted environment data.

Be respectful and constructive when discussing issues and reviewing
changes. Technical disagreements should focus on evidence,
correctness, maintainability and the project's documented scope.

### Maintenance expectations

Keep package metadata, the lockfile, generated SBOM and documentation
consistent. Review dependency updates before adopting them. Changes
to evidence formats, release decisions, authentication, persistence
or baseline trust should include appropriate regression tests.

## Versioning and release maintenance

The package version is maintained in `package.json`. Keep the package
metadata, lockfile, generated SBOM and documentation consistent when
preparing a version change.

A version should only be described as released after the corresponding
release has actually been published. Do not create retrospective
release notes or claim verification that was not performed.

Before a release:

1. Review the implementation and the changes being released.
2. Run the applicable tests, environment checks and package verification.
3. Review dependency updates and regenerate the SBOM when dependencies change.
4. Check the README, reference and security documentation for accuracy.
5. Verify the release artefacts and supported Node.js versions.
6. Record known limitations honestly.

Changes affecting evidence formats, test identity, baseline trust,
release decisions, authentication or persistence require appropriate
regression coverage.
