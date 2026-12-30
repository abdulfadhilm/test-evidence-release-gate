# Reference

Use this guide for command details, CI setup and the optional local API.

## CLI

Run commands from the repository root:

```bash
node app/cli.mjs <command>
```

Use `node app/cli.mjs --help` for the full command list. Add `--help` or `-h` after a command to see its options.

| Command | Purpose |
|---|---|
| `validate <report.json|->` | Check an evidence report |
| `import-junit <input.xml|->` | Convert JUnit XML to an evidence report |
| `summary <report.json|->` | Show run totals |
| `compare <baseline.json> <current.json|->` | Compare two runs |
| `check <current.json|->` | Apply a release policy |
| `hash <report.json|->` | Create an evidence fingerprint |
| `verify-hash <report.json> <sha256>` | Check a fingerprint |

### Input and output

Commands that read JSON or XML accept `-` for standard input. `compare` accepts only one standard-input file per run.

The `validate`, `summary`, `compare`, `check` and `hash` commands accept `--json <file|->`. The JUnit importer uses `--output <file|->`. Use `-` to write JSON to standard output.

Output files are created without overwriting existing files. Choose a new path for each run.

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

All eight options shown are required. Use the actual source commit SHA, a unique run ID and ISO 8601 timestamps.

Optional provenance options are:

`--ci-provider`, `--repository`, `--repository-url`, `--workflow`, `--job`, `--run-url`, `--actor`, `--environment`, `--runner`, `--trigger` and `--run-number`.

To read XML from standard input, use `-` as the input path. To write the report to standard output, use `--output -`.

The importer enforces these limits:

- XML input: 10 MiB.
- Nesting depth: 100.
- XML nodes: 100,000.
- Test cases per run: 10,000.
- Retained failure or error text: 4,096 characters.

DOCTYPE and entity declarations are not supported. Some framework-specific JUnit extensions may not be supported.

### Compare and check

Compare two reports:

```bash
node app/cli.mjs compare baseline.json current.json
```

Both reports must belong to the same project and branch.

Evaluate a report:

```bash
node app/cli.mjs check current.json \
  --baseline baseline.json \
  --policy policy.json
```

The baseline and policy arguments are optional. A trusted baseline is needed when the policy checks for new failures. Without one, that check is inconclusive.

### Fingerprints

Create a fingerprint:

```bash
node app/cli.mjs hash current.json
```

Verify it later:

```bash
node app/cli.mjs verify-hash current.json YOUR_SHA256_FINGERPRINT
```

A fingerprint detects changes to the report. It does not prove the report's author or source.

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Release check passed |
| `1` | Release policy failed |
| `2` | Command, input or configuration error |
| `3` | Evidence is inconclusive |

An inconclusive result is not a pass.

## Evidence flow

The tool processes results created by a test runner or CI system:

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

The CLI does not execute tests. The current evidence schema is 2.1; valid schema 2.0 reports are also accepted. Reports need matching project and branch identities for comparison. Incomplete evidence is marked inconclusive.

Supported Node.js release lines are 22, 24 and 26. Package minimums are 22.13.0, 24.0.0 and 26.0.0. The security patch floors used for this release are 22.24.0, 24.24.0 and 26.15.1. Use the latest security updates.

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

`outputFile` sets the report path. If omitted, the reporter uses `TEST_EVIDENCE_RELEASE_GATE_OUTPUT` or `test-evidence-release-gate-results.json`.

The reporter records each test attempt, including retries. Test IDs are SHA-256 hashes based on the normalized project name, relative test-file path and title path. An occurrence number distinguishes duplicate test definitions. IDs remain stable when those inputs stay the same.

### Upload to the local API

Set these variables to enable uploads:

- `TEST_EVIDENCE_RELEASE_GATE_API_URL`
- `TEST_EVIDENCE_RELEASE_GATE_PROJECT_TOKEN`

Also set `TEST_EVIDENCE_RELEASE_GATE_PROJECT_ID` and commit and branch metadata. The reporter accepts `TEST_EVIDENCE_RELEASE_GATE_COMMIT_SHA` and `TEST_EVIDENCE_RELEASE_GATE_BRANCH`. In GitHub Actions, it can use `GITHUB_SHA` and `GITHUB_REF_NAME`.

Use an HTTPS origin for the API URL. HTTP is accepted only for loopback development. Do not put credentials in the URL.

## CI integration

The examples below are templates. They assume the tool is available at `./test-evidence-release-gate` and the test runner writes `test-results/junit.xml`. Change the paths, test command and project metadata to match your repository.

Create `baselines/main.json` from a reviewed run on the target branch. Protect it from unreviewed changes. For pull or merge requests, compare against the target branch baseline. Never replace a trusted baseline with evidence from an unreviewed change.

Make sure the test runner writes JUnit XML even when tests fail. Keep the test command's failure status: a passing evidence check must not hide a failed test run.

### GitHub Actions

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
        with:
          persist-credentials: false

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

      - name: Keep failed tests failing
        if: steps.tests.outcome == 'failure'
        run: exit 1

      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: test-evidence
          path: test-evidence-release-gate-results.json
          if-no-files-found: ignore
```

### GitLab CI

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

### Jenkins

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

### CI provenance and baselines

Automatic detection supports GitHub Actions, GitLab CI, Jenkins, CircleCI, Azure Pipelines and Buildkite. Local runs use local. The evidence schema also accepts other, which can be set with --ci-provider.

The tool maps known CI fields only. It does not copy arbitrary environment variables, tokens or job payloads. Repository and run URLs are kept only when they use HTTPS and contain no credentials, query strings or fragments.

Use a trusted baseline from the same project and branch. For pull requests, use the target branch's baseline. If a policy requires new-failure detection and no baseline is supplied, the result is inconclusive.

See the [example reports](../examples/) and [release policy](../examples/test-evidence-release-gate.policy.json).

## Optional local API

The API adds authenticated uploads and SQLite run history. The CLI does not need it.

The server listens on `127.0.0.1:4173` by default. It accepts only loopback addresses (`127.0.0.1`, `localhost` or `::1`). Use it with one trusted operator. Do not expose it to an untrusted network.

### Start

Set `TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY` through an environment variable or secret manager, then run:

```bash
npm run api
```

The key must contain 24 to 256 printable ASCII characters with no whitespace. Do not store it in a tracked file.

The default database is `data/test-evidence-release-gate.sqlite`. Set `TEST_EVIDENCE_RELEASE_GATE_DB_PATH` to change the path. Use `:memory:` for an in-memory database.

### Authentication

The administrator key creates projects and manages their credentials. A project credential authorizes run operations.

Credentials are generated randomly, stored as SHA-256 hashes and shown only when created or rotated. They can be revoked. Rotation invalidates the previous credential.

Send a project credential as a bearer token:

```http
Authorization: Bearer rp_<project-credential>
```

Save it securely when it is shown.

### Endpoints

| Method | Path | Access |
|---|---|---|
| `GET` | `/api/health` | Public |
| `POST` | `/api/test-evidence-release-gate/projects` | Administrator key |
| `POST` | `/api/test-evidence-release-gate/projects/{projectId}/rotate` | Administrator key |
| `DELETE` | `/api/test-evidence-release-gate/projects/{projectId}/credential` | Administrator key |
| `POST` | `/api/test-evidence-release-gate/runs` | Project credential |
| `GET` | `/api/test-evidence-release-gate/runs` | Project credential |
| `GET` | `/api/test-evidence-release-gate/runs/{runId}` | Project credential |
| `DELETE` | `/api/test-evidence-release-gate/runs/{runId}` | Project credential |
| `GET` | `/api/test-evidence-release-gate/runs/{runId}/summary` | Project credential |
| `GET` | `/api/test-evidence-release-gate/runs/{runId}/comparison` | Project credential |
| `POST` | `/api/test-evidence-release-gate/runs/{runId}/evaluate` | Project credential |

The API definition is in [openapi.yaml](../openapi.yaml).

### Run history

The list endpoint accepts `limit` (1 to 100, default 100) and `before` (a run ID cursor). Results are newest first. A response includes `nextCursor` when another page is available.

Unknown or repeated query parameters, invalid limits and unknown cursors return HTTP 400. Reusing a run ID returns a conflict.

A comparison uses the latest earlier run for the same project and branch. If no earlier run exists, `comparable` is false and `baselineRunId` is null. A missing current run returns HTTP 404.

### Limits and storage

- SQLite schema version: 4.
- General JSON request limit: 1 MiB.
- Run submission limit: 64 MiB.
- JSON requests must use `Content-Type: application/json`.
- Project credentials restrict access to that project's runs.
- Invalid legacy evidence is treated as inconclusive.

The database contains internal test evidence. Restrict access to its directory. On POSIX systems, database, WAL and SHM files use owner-only permissions. On Windows, apply an ACL that limits access to the intended operator.

Stop the API before backing up its database. Keep the backup outside the repository, protect it, and test recovery using a copy. This release does not provide automatic backups or managed recovery.

## Troubleshooting

When reporting a problem, include the command, tool and Node.js versions, exit code and relevant run metadata. Keep stderr separate from JSON output on stdout. Use small, sanitised examples.

Do not include credentials, private repository details or raw test evidence in public reports.

## Contributing

Before submitting a change:

1. Check the implementation and related documentation.
2. Keep the change focused.
3. Add tests when behaviour changes.
4. Update affected examples and documentation.
5. Run the relevant checks.

Describe the problem, the change and how you tested it. Note any compatibility or security impact. Keep package metadata, the lockfile and SBOM in sync.

Changes to evidence formats, test identity, baseline handling, release decisions, authentication or storage need regression tests.

## Release checklist

1. Review the changes and known limitations.
2. Run the test suite and package checks.
3. Review dependency updates and regenerate the SBOM when needed.
4. Check documentation and examples.
5. Verify the package contents and supported Node.js versions.
6. Publish the release before describing it as released.
