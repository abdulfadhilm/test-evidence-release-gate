#!/usr/bin/env node

import { createReadStream, realpathSync } from "node:fs";
import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateTestRun } from "../packages/schema/validate.mjs";
import { importJUnitXml, MAX_XML_BYTES } from "../packages/junit/importer.mjs";
import { createProvenanceFromEnvironment } from "../packages/schema/provenance.mjs";
import { hashEvidence, hashJsonValue, hashReleaseDecision, verifyEvidenceHash } from "../packages/core/provenance.mjs";
import {
  summarizeRun,
  compareRuns,
  evaluateReleasePolicy,
  normalizeReleasePolicy
} from "../packages/core/runtime.mjs";

const EXIT = {
  pass: 0,
  fail: 1,
  error: 2,
  inconclusive: 3
};

const MAX_REPORT_JSON_BYTES = 64 * 1024 * 1024;
const MAX_POLICY_JSON_BYTES = 1024 * 1024;

class CliError extends Error {
  constructor(message, exitCode = EXIT.error) {
    super(message);
    this.exitCode = exitCode;
  }
}

function usage() {
  return [
    "Test Evidence Release Gate - release assurance and test evidence intelligence",
    "",
    "Usage:",
    "  test-evidence-release-gate --help",
    "  test-evidence-release-gate --version",
    "  test-evidence-release-gate validate <report.json|-> [--json <file|->]",
    "  test-evidence-release-gate import-junit <input.xml|-> --output <file|-> [metadata]",
    "  test-evidence-release-gate summary <report.json|-> [--json <file|->]",
    "  test-evidence-release-gate compare <baseline.json> <current.json|-> [--json <file|->]",
    "  test-evidence-release-gate check <current.json|-> [options]",
    "  test-evidence-release-gate hash <report.json|-> [--json <file|->]",
    "  test-evidence-release-gate verify-hash <report.json> <sha256>",
    "",
    "Options for import-junit:",
    "  --output <file|->       Destination report, or - for stdout",
    "  --project-id <id>        Stable project identifier",
    "  --project <name>         Test project name",
    "  --branch <name>          Source branch",
    "  --commit-sha <sha>       Source commit identifier",
    "  --run-id <id>            Unique test run identifier",
    "  --started-at <timestamp> Run start time (ISO 8601)",
    "  --completed-at <timestamp> Run completion time (ISO 8601)",
    "",
    "The eight base import-junit options above are required.",
    "Optional provenance: --ci-provider, --repository, --repository-url, --workflow, --job, --run-url, --actor, --environment, --runner, --trigger, --run-number.",
    "Use ISO 8601 timestamps, for example <ISO-8601 timestamp>.",
    "Use the actual source commit SHA and a unique run ID.",
    "JSON output:",
    "  --json <file|->    Write JSON to a new file, or use - for stdout",
    "  Use - as an input path to read JSON or XML from stdin.",
    "  Use --output - with import-junit to emit the report to stdout.",
    "",
    "Options for check:",
    "  --baseline <file>  Compare against an explicit baseline report",
    "  --policy <file>    Load release policy from a JSON file",
    "  --json <file|->    Write the complete result to a file or stdout",
    "  --help             Show this help",
    "",
    "Examples:",
    "  test-evidence-release-gate validate test-evidence-release-gate-results.json",
    "  test-evidence-release-gate summary test-evidence-release-gate-results.json",
    "  test-evidence-release-gate compare baseline.json current.json",
    "  test-evidence-release-gate check current.json --baseline baseline.json --policy policy.json",
    "  test-evidence-release-gate hash current.json",
    "  test-evidence-release-gate verify-hash current.json <sha256>",
    "  test-evidence-release-gate import-junit results.xml --output run.json --project-id app --project chromium --branch main --commit-sha <sha> --run-id <id> --started-at <ISO-8601> --completed-at <ISO-8601>",
    "",
    "JSON output files are created exclusively; existing files are never overwritten.",
    "Run history, comparisons and release decisions use the same project and branch.",
    "",
    "Exit codes:",
    "  0  Passed",
    "  1  Release policy failed",
    "  2  Invalid command, input or configuration",
    "  3  Evidence is inconclusive"
  ].join("\n");
}

function commandUsage(command) {
  const help = {
    validate: [
      "Validate a Test Evidence Release Gate evidence report.",
      "",
      "Usage: test-evidence-release-gate validate <report.json|-> [--json <file|->]",
      "",
      "Options:",
      "  --json <file|->  Write validation details to a new file or stdout",
      "  -h, --help       Show this command help"
    ],
    "import-junit": [
      "Convert JUnit XML into a validated Test Evidence Release Gate evidence report.",
      "",
      "Usage: test-evidence-release-gate import-junit <input.xml|-> --output <file|-> [metadata]",
      "",
      "Required options:",
      "  --output <file|->  Destination report; use - for stdout",
      "  --project-id <id>  Stable project identifier",
      "  --project <name>   Test project name",
      "  --branch <name>    Source branch",
      "  --commit-sha <sha> Source commit identifier",
      "  --run-id <id>      Unique test run identifier",
      "  --started-at <ts>  Run start time (ISO 8601)",
      "  --completed-at <ts> Run completion time (ISO 8601)",
      "",
      "Optional provenance: --ci-provider, --repository, --repository-url, --workflow, --job, --run-url, --actor, --environment, --runner, --trigger, --run-number",
      "Use - as input to read XML from stdin."
    ],
    summary: [
      "Summarise the results in a Test Evidence Release Gate evidence report.",
      "",
      "Usage: test-evidence-release-gate summary <report.json|-> [--json <file|->]",
      "",
      "Options:",
      "  --json <file|->  Write summary data to a new file or stdout",
      "  -h, --help       Show this command help"
    ],
    compare: [
      "Compare a current run with a baseline from the same project and branch.",
      "",
      "Usage: test-evidence-release-gate compare <baseline.json> <current.json|-> [--json <file|->]",
      "",
      "Options:",
      "  --json <file|->  Write comparison data to a new file or stdout",
      "  -h, --help       Show this command help",
      "Only one input may be read from stdin."
    ],
    check: [
      "Evaluate evidence against a deterministic release policy.",
      "",
      "Usage: test-evidence-release-gate check <current.json|-> [options]",
      "",
      "Options:",
      "  --baseline <file>  Compare against an explicit baseline report",
      "  --policy <file>    Load release policy from a JSON file",
      "  --json <file|->   Write the complete result to a new file or stdout",
      "  -h, --help        Show this command help",
      "Exit codes: 0 pass, 1 policy failure, 2 command/input error, 3 inconclusive."
    ],
    hash: [
      "Calculate a SHA-256 fingerprint for a validated evidence report.",
      "",
      "Usage: test-evidence-release-gate hash <report.json|-> [--json <file|->]",
      "",
      "Options:",
      "  --json <file|->  Write hash details to a new file or stdout",
      "  -h, --help       Show this command help"
    ],
    "verify-hash": [
      "Verify a report against a previously recorded SHA-256 fingerprint.",
      "",
      "Usage: test-evidence-release-gate verify-hash <report.json> <sha256>",
      "",
      "  -h, --help  Show this command help"
    ]
  };

  return (help[command] ?? [usage()]).join("\n");
}

function decodeUtf8(buffer, label) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw new CliError(`${label} is not valid UTF-8.`);
  }
}

async function readStdinUtf8(maxBytes, label) {
  if (process.stdin.isTTY) {
    throw new CliError(`No ${label} was piped to stdin. Pass a file path or pipe input to the command.`);
  }

  const chunks = [];
  let totalBytes = 0;

  try {
    for await (const chunk of process.stdin) {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        throw new CliError(`${label} exceeds the ${maxBytes} byte limit.`);
      }
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(`Cannot read ${label} from stdin: ${error.message}`);
  }

  return decodeUtf8(Buffer.concat(chunks), label);
}

async function readLimitedUtf8(filePath, maxBytes) {
  if (filePath === "-") return readStdinUtf8(maxBytes, "JUnit XML");

  const stream = createReadStream(filePath);
  const chunks = [];
  let totalBytes = 0;

  try {
    for await (const chunk of stream) {
      totalBytes += chunk.length;

      if (totalBytes > maxBytes) {
        stream.destroy();
        throw new CliError(
          `JUnit XML exceeds the ${maxBytes} byte limit.`
        );
      }

      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof CliError) throw error;

    throw new CliError(
      `Cannot read JUnit XML "${filePath}": ${error.message}`
    );
  }

  return decodeUtf8(Buffer.concat(chunks), "JUnit XML");
}
async function readBoundedUtf8(filePath, maxBytes, label) {
  if (filePath === "-") return readStdinUtf8(maxBytes, label);

  const absolutePath = path.resolve(filePath);
  const stream = createReadStream(absolutePath);
  const chunks = [];
  let totalBytes = 0;

  try {
    for await (const chunk of stream) {
      totalBytes += chunk.length;

      if (totalBytes > maxBytes) {
        stream.destroy();
        throw new CliError(
          `${label} exceeds the ${maxBytes} byte limit.`
        );
      }

      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof CliError) throw error;

    throw new CliError(
      `Cannot read ${label} "${absolutePath}": ${error.message}`
    );
  }

  return decodeUtf8(Buffer.concat(chunks), label);
}

async function readJson(filePath, label, maxBytes) {
  const absolutePath = filePath === "-" ? "-" : path.resolve(filePath);
  let content;

  try {
    content = await readBoundedUtf8(absolutePath, maxBytes, label);
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(`Cannot read ${label} "${absolutePath}": ${error.message}`);
  }

  try {
    const jsonText = content.charCodeAt(0) === 0xfeff
      ? content.slice(1)
      : content;
    return JSON.parse(jsonText);
  } catch (error) {
    throw new CliError(`Invalid JSON in ${label} "${absolutePath}": ${error.message}`);
  }
}

async function readRun(filePath) {
  const value = await readJson(filePath, "report", MAX_REPORT_JSON_BYTES);
  const validation = validateTestRun(value);

  if (!validation.valid) {
    const details = validation.issues
      .map((issue) => `  ${issue.path}: ${issue.message}`)
      .join("\n");

    throw new CliError(`Report validation failed:\n${details}`);
  }

  return validation.data;
}

async function readPolicy(filePath) {
  if (!filePath) return normalizeReleasePolicy();

  const value = await readJson(filePath, "policy", MAX_POLICY_JSON_BYTES);

  try {
    return normalizeReleasePolicy(value);
  } catch (error) {
    throw new CliError(error.message);
  }
}

function printSummary(summary) {
  console.log(`Tests:       ${summary.total}`);
  console.log(`Passed:      ${summary.passed}`);
  console.log(`Failed:      ${summary.failed}`);
  console.log(`Skipped:     ${summary.skipped}`);
  console.log(`Timed out:   ${summary.timedOut}`);
  console.log(`Interrupted: ${summary.interrupted}`);
  console.log(`Pass rate:   ${summary.passRate}%`);
  console.log(`Duration:    ${(summary.durationMs / 1000).toFixed(2)}s`);
}

function printComparison(comparison) {
  console.log(`Baseline:            ${comparison.baselineRunId}`);
  console.log(`Current:             ${comparison.currentRunId}`);
  console.log(`New failures:        ${comparison.newFailures.length}`);
  console.log(`Persistent failures: ${comparison.persistentFailures.length}`);
  console.log(`Recovered:           ${comparison.recovered.length}`);
  console.log(`New tests:           ${comparison.newTests.length}`);
  console.log(`Removed tests:       ${comparison.removedTests.length}`);

  for (const item of comparison.newFailures) {
    console.log(`  NEW FAILURE: ${item.title} (${item.testId})`);
  }

  for (const item of comparison.persistentFailures) {
    console.log(`  STILL FAILING: ${item.title} (${item.testId})`);
  }

  for (const item of comparison.recovered) {
    console.log(`  RECOVERED: ${item.title} (${item.testId})`);
  }
}

function parseCheckOptions(args) {
  const options = {
    baseline: null,
    policy: null,
    json: null
  };

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];

    if (argument === "--help" || argument === "-h") {
      options.help = true;
      continue;
    }

    if (!["--baseline", "--policy", "--json"].includes(argument)) {
      throw new CliError(`Unknown option "${argument}".`);
    }

    const value = args[index + 1];

    if (!value || value.startsWith("--")) {
      throw new CliError(`Option "${argument}" requires a file path.`);
    }

    const key = argument.slice(2);

    if (options[key] !== null) {
      throw new CliError(`Option "${argument}" was supplied more than once.`);
    }

    options[key] = value;
    index += 1;
  }

  return options;
}


function parseJsonOutput(args, commandName) {
  let output = null;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];

    if (argument === "--help" || argument === "-h") {
      return { help: true, output: null };
    }

    if (argument !== "--json") {
      throw new CliError(`Unknown ${commandName} option "${argument}".`);
    }

    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new CliError('Option "--json" requires a file path.');
    }
    if (output !== null) {
      throw new CliError('Option "--json" was supplied more than once.');
    }

    output = value;
    index += 1;
  }

  return { help: false, output };
}

async function writeJsonExclusive(filePath, value, label = "JSON output") {
  const absolutePath = path.resolve(filePath);
  try {
    await writeFile(
      absolutePath,
      `${JSON.stringify(value, null, 2)}\n`,
      { encoding: "utf8", flag: "wx" }
    );
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new CliError(`${label} already exists: "${absolutePath}". Choose another path.`);
    }
    throw new CliError(`Cannot write ${label.toLowerCase()} "${absolutePath}": ${error.message}`);
  }
  return absolutePath;
}

async function emitJsonOutput(output, value, label) {
  if (output === "-") {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
    return;
  }

  if (output) {
    const filePath = await writeJsonExclusive(output, value, label);
    console.log(`JSON result: ${filePath}`);
  }
}

function parseJUnitOptions(args) {
  const names = new Map([
    ["--output", "output"],
    ["--project-id", "projectId"],
    ["--project", "project"],
    ["--branch", "branch"],
    ["--commit-sha", "commitSha"],
    ["--run-id", "runId"],
    ["--started-at", "startedAt"],
    ["--completed-at", "completedAt"],
    ["--ci-provider", "ciProvider"],
    ["--repository", "repository"],
    ["--repository-url", "repositoryUrl"],
    ["--workflow", "workflow"],
    ["--job", "job"],
    ["--run-url", "runUrl"],
    ["--actor", "actor"],
    ["--environment", "environment"],
    ["--runner", "runner"],
    ["--trigger", "trigger"],
    ["--run-number", "runNumber"]
  ]);

  const options = {};

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") return { help: true };

    const key = names.get(argument);

    if (!key) {
      throw new CliError(`Unknown import-junit option "${argument}".`);
    }

    const value = args[index + 1];

    if (!value || value.startsWith("--")) {
      throw new CliError(`Option "${argument}" requires a value.`);
    }

    if (Object.hasOwn(options, key)) {
      throw new CliError(`Option "${argument}" was supplied more than once.`);
    }

    options[key] = value;
    index += 1;
  }

  const required = [
    "output",
    "projectId",
    "project",
    "branch",
    "commitSha",
    "runId",
    "startedAt",
    "completedAt"
  ];

  const missing = required.filter((key) => !options[key]);

  if (missing.length > 0) {
    throw new CliError(
      `Missing import-junit option(s): ${missing.join(", ")}.`
    );
  }

  return options;
}
function assertSameBranch(baseline, current) {
  if (baseline.branch !== current.branch) {
    throw new CliError(
      `Cannot compare runs from different branches ("${baseline.branch}" and "${current.branch}").`
    );
  }
}
async function runCheck(current, options) {
  const policy = await readPolicy(options.policy);
  const evidenceHash = hashEvidence(current);
  const policyHash = hashJsonValue(policy);
  let comparison = null;
  let baselineHash = null;
  let newFailureCount = 0;

  if (options.baseline) {
    const baseline = await readRun(options.baseline);
    baselineHash = hashEvidence(baseline);

    try {
      assertSameBranch(baseline, current);
      comparison = compareRuns(baseline, current);
    } catch (error) {
      throw new CliError(`Baseline comparison failed: ${error.message}`);
    }

    newFailureCount = comparison.newFailures.length;
  }

  let result;
  if (policy.failOnNewFailures && !comparison) {
    result = {
      outcome: "inconclusive",
      reasons: ["The policy requires new-failure detection, but no baseline was supplied."],
      summary: summarizeRun(current),
      comparison: null,
      policy
    };
  } else {
    result = {
      ...evaluateReleasePolicy(current, policy, newFailureCount),
      summary: summarizeRun(current),
      comparison,
      policy
    };
  }

  const decisionHash = hashReleaseDecision({
    evidenceHash: evidenceHash.digest,
    baselineHash: baselineHash?.digest ?? null,
    policyHash: policyHash.digest,
    outcome: result.outcome,
    reasons: result.reasons
  });

  return {
    ...result,
    evidenceHash,
    baselineHash,
    policyHash,
    decisionHash
  };
}

async function main(args) {
  const [command, ...remaining] = args;

  if (command === "--version" || command === "-v" || command === "version") {
    if (remaining.length > 0) {
      throw new CliError("Usage: test-evidence-release-gate --version");
    }

    const packagePath = fileURLToPath(new URL("../package.json", import.meta.url));
    const packageData = JSON.parse(await readFile(packagePath, "utf8"));
    console.log(`Test Evidence Release Gate ${packageData.version}`);
    return EXIT.pass;
  }

  if (!command || command === "--help" || command === "-h") {
    console.log(usage());
    return EXIT.pass;
  }

  if (
    ["validate", "import-junit", "summary", "compare", "check", "hash", "verify-hash"].includes(command) &&
    remaining.length === 1 &&
    ["--help", "-h"].includes(remaining[0])
  ) {
    console.log(commandUsage(command));
    return EXIT.pass;
  }

  if (command === "hash") {
    if (!remaining[0] || remaining[0].startsWith("--")) {
      throw new CliError("Usage: test-evidence-release-gate hash <report.json|-> [--json <file|->]");
    }
    const options = parseJsonOutput(remaining.slice(1), "hash");
    if (options.help) { console.log(commandUsage(command)); return EXIT.pass; }
    const run = await readRun(remaining[0]);
    const result = { runId: run.runId, projectId: run.projectId, ...hashEvidence(run) };
    if (options.output !== "-") {
      console.log(`Evidence hash: ${result.digest}`);
      console.log(`Algorithm:     ${result.algorithm}`);
      console.log(`Run:           ${result.runId}`);
    }
    await emitJsonOutput(options.output, result, "Evidence hash output");
    return EXIT.pass;
  }

  if (command === "verify-hash") {
    if (remaining.length !== 2 || remaining.some(value => !value || value.startsWith("--"))) {
      throw new CliError("Usage: test-evidence-release-gate verify-hash <report.json> <sha256>");
    }
    const run = await readRun(remaining[0]);
    const verified = verifyEvidenceHash(run, remaining[1]);
    console.log(`Evidence integrity: ${verified ? "VERIFIED" : "MISMATCH"}`);
    console.log(`Run:                ${run.runId}`);
    console.log(`Actual SHA-256:     ${hashEvidence(run).digest}`);
    if (!verified) throw new CliError("Evidence hash does not match the supplied SHA-256 digest.");
    return EXIT.pass;
  }

  if (command === "import-junit") {
    const inputPath = remaining[0];

    if (!inputPath || inputPath.startsWith("--")) {
      throw new CliError(
        "Usage: test-evidence-release-gate import-junit <input.xml|-> --output <file|-> [metadata]"
      );
    }

    const options = parseJUnitOptions(remaining.slice(1));
    if (options.help) {
      console.log(commandUsage(command));
      return EXIT.pass;
    }
    const absoluteOutput = options.output === "-" ? "-" : path.resolve(options.output);

    if (absoluteOutput !== "-") {
      try {
        await lstat(absoluteOutput);
        throw new CliError(`Report output already exists: ${absoluteOutput}`);
      } catch (error) {
        if (error instanceof CliError) throw error;
        if (error.code !== "ENOENT") {
          throw new CliError(`Cannot inspect report output "${absoluteOutput}": ${error.message}`);
        }
      }
    }

    const xml = await readLimitedUtf8(inputPath, MAX_XML_BYTES);

    const run = importJUnitXml(xml, {
      projectId: options.projectId,
      project: options.project,
      branch: options.branch,
      commitSha: options.commitSha,
      runId: options.runId,
      startedAt: options.startedAt,
      completedAt: options.completedAt,
      provenance: {
        ...createProvenanceFromEnvironment(process.env, `${process.platform}/${process.arch}`),
        ...(options.ciProvider ? { provider: options.ciProvider } : {}),
        ...(options.repository ? { repository: options.repository } : {}),
        ...(options.repositoryUrl ? { repositoryUrl: options.repositoryUrl } : {}),
        ...(options.workflow ? { workflow: options.workflow } : {}),
        ...(options.job ? { job: options.job } : {}),
        ...(options.runUrl ? { runUrl: options.runUrl } : {}),
        ...(options.actor ? { actor: options.actor } : {}),
        ...(options.environment ? { environment: options.environment } : {}),
        ...(options.runner ? { runner: options.runner } : {}),
        ...(options.trigger ? { trigger: options.trigger } : {}),
        ...(options.runNumber ? { runNumber: options.runNumber } : {})
      }
    });

    if (absoluteOutput === "-") {
      process.stdout.write(`${JSON.stringify(run, null, 2)}\n`);
    } else {
      try {
        await writeFile(
          absoluteOutput,
          `${JSON.stringify(run, null, 2)}\n`,
          { encoding: "utf8", flag: "wx" }
        );
      } catch (error) {
        if (error.code === "EEXIST") {
          throw new CliError(
            `Report output already exists: "${absoluteOutput}". Choose another path.`
          );
        }

        throw new CliError(
          `Cannot write report "${absoluteOutput}": ${error.message}`
        );
      }

      console.log("JUnit import: SUCCESS");
      console.log(`Run:          ${run.runId}`);
      console.log(`Project:      ${run.projectId}`);
      console.log(`Status:       ${run.status}`);
      console.log(`Results:      ${run.results.length}`);
      console.log(`Report:       ${absoluteOutput}`);
    }

    return EXIT.pass;
  }
  if (command === "validate") {
    if (!remaining[0] || remaining[0].startsWith("--")) {
      throw new CliError("Usage: test-evidence-release-gate validate <report.json|-> [--json <file|->]");
    }
    const options = parseJsonOutput(remaining.slice(1), "validate");
    if (options.help) { console.log(commandUsage(command)); return EXIT.pass; }
    const run = await readRun(remaining[0]);
    const result = {
      valid: true,
      runId: run.runId,
      projectId: run.projectId,
      branch: run.branch,
      resultCount: run.results.length
    };
    if (options.output !== "-") {
      console.log(`Valid report: ${run.runId}`);
      console.log(`Project:      ${run.projectId}`);
      console.log(`Branch:       ${run.branch}`);
      console.log(`Results:      ${run.results.length}`);
    }
    await emitJsonOutput(options.output, result, "Validation output");
    return EXIT.pass;
  }

  if (command === "summary") {
    if (!remaining[0] || remaining[0].startsWith("--")) {
      throw new CliError("Usage: test-evidence-release-gate summary <report.json|-> [--json <file|->]");
    }
    const options = parseJsonOutput(remaining.slice(1), "summary");
    if (options.help) { console.log(commandUsage(command)); return EXIT.pass; }
    const run = await readRun(remaining[0]);
    const summary = {
      runId: run.runId,
      projectId: run.projectId,
      branch: run.branch,
      commitSha: run.commitSha,
      status: run.status,
      ...summarizeRun(run)
    };
    if (options.output !== "-") {
      console.log(`Run: ${run.runId}`);
      console.log(`Status: ${run.status}`);
      printSummary(summary);
    }
    await emitJsonOutput(options.output, summary, "Summary output");
    return EXIT.pass;
  }

  if (command === "compare") {
    if (remaining.length < 2 || remaining[0].startsWith("--") || remaining[1].startsWith("--")) {
      throw new CliError("Usage: test-evidence-release-gate compare <baseline.json> <current.json|-> [--json <file|->]");
    }
    const options = parseJsonOutput(remaining.slice(2), "compare");
    if (options.help) { console.log(commandUsage(command)); return EXIT.pass; }

    if (remaining[0] === "-" && remaining[1] === "-") {
      throw new CliError("Only one input can be read from stdin in a single command.");
    }

    const baseline = await readRun(remaining[0]);
    const current = await readRun(remaining[1]);
    let comparison;

    try {
      assertSameBranch(baseline, current);
      comparison = compareRuns(baseline, current);
    } catch (error) {
      throw new CliError(`Baseline comparison failed: ${error.message}`);
    }

    if (options.output !== "-") printComparison(comparison);
    await emitJsonOutput(options.output, comparison, "Comparison output");
    return EXIT.pass;
  }

  if (command === "check") {
    const currentPath = remaining[0];

    if (!currentPath || currentPath.startsWith("--")) {
      throw new CliError("Usage: test-evidence-release-gate check <current.json|-> [options]");
    }

    const options = parseCheckOptions(remaining.slice(1));

    if (currentPath === "-" && options.baseline === "-") {
      throw new CliError("Only one input can be read from stdin in a single command.");
    }

    if (options.help) {
      console.log(commandUsage(command));
      return EXIT.pass;
    }

    const current = await readRun(currentPath);
    const result = await runCheck(current, options);

    const jsonResult = {
      runId: current.runId,
      ...result
    };

    if (options.json !== "-") {
      console.log(`Release check: ${result.outcome.toUpperCase()}`);
      printSummary(result.summary);

      if (result.comparison) {
        console.log("");
        printComparison(result.comparison);
      }

      for (const reason of result.reasons) {
        console.log(`Reason: ${reason}`);
      }
    }

    await emitJsonOutput(options.json, jsonResult, "JSON output");

    return EXIT[result.outcome];
  }

  throw new CliError(`Unknown command "${command}".\n\n${usage()}`);
}

const invokedPath = process.argv[1]
  ? realpathSync(process.argv[1])
  : "";

if (invokedPath === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`Test Evidence Release Gate: ${error.message}`);
      process.exitCode = error instanceof CliError ? error.exitCode : EXIT.error;
    }
  );
}
