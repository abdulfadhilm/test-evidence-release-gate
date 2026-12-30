import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual
} from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import * as sqlite from "node:sqlite";
import { validateTestRun } from "../packages/schema/validate.mjs";
import { hashEvidence, hashJsonValue, hashReleaseDecision } from "../packages/core/provenance.mjs";
import {
  summarizeRun,
  compareRuns,
  evaluateReleasePolicy,
  normalizeReleasePolicy
} from "../packages/core/runtime.mjs";

const MAX_STRING = 4096;
const MAX_RUN_BODY_SIZE = 64 * 1024 * 1024;
function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function safeEqual(left, right) {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function bearerToken(request) {
  const header = request.headers.authorization;
  if (typeof header !== "string") return null;

  const match = header.match(/^Bearer ([\x21-\x7e]{20,256})$/);
  return match ? match[1] : null;
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validString(value, max = MAX_STRING) {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= max;
}

function validTimestamp(value) {
  if (typeof value !== "string") return false;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return false;

  try {
    return new Date(value).toISOString() === value;
  } catch {
    return false;
  }
}

function hasOnlyKeys(value, allowed) {
  return Object.keys(value).every((key) => allowed.has(key));
}

function makeCredential() {
  return `rp_${randomBytes(32).toString("base64url")}`;
}

export function createTestEvidenceReleaseGateService() {
  const configuredPath = process.env.TEST_EVIDENCE_RELEASE_GATE_DB_PATH || "data/test-evidence-release-gate.sqlite";
  const databasePath = configuredPath === ":memory:"
    ? configuredPath
    : path.resolve(configuredPath);

  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });
  }

  const Database = sqlite.Database ?? sqlite.DatabaseSync;
  const database = new Database(databasePath);

  database.exec("PRAGMA foreign_keys = ON;");
  database.exec("PRAGMA trusted_schema = OFF;");
  database.exec("PRAGMA busy_timeout = 5000;");
  database.exec("PRAGMA journal_mode = WAL;");
  database.exec("PRAGMA synchronous = FULL;");

  if (databasePath !== ":memory:" && process.platform !== "win32") {
    for (const filePath of [
      databasePath,
      `${databasePath}-wal`,
      `${databasePath}-shm`
    ]) {
      if (existsSync(filePath)) chmodSync(filePath, 0o600);
    }
  }

  const currentVersion = database.prepare(
    "PRAGMA user_version"
  ).get().user_version;

  const supportedVersion = 4;

  if (currentVersion > supportedVersion) {
    database.close();
    throw new Error(
      `Database schema version ${currentVersion} is newer than supported version ${supportedVersion}.`
    );
  }

  if (currentVersion < 1) {
    database.exec("BEGIN IMMEDIATE;");

    try {
      database.exec(`
        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          token_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          revoked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS runs (
          project_id TEXT NOT NULL,
          run_id TEXT NOT NULL,
          schema_version TEXT NOT NULL,
          commit_sha TEXT NOT NULL,
          branch TEXT NOT NULL,
          started_at TEXT NOT NULL,
          completed_at TEXT NOT NULL,
          result_count INTEGER NOT NULL,
          payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (project_id, run_id),
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_runs_project_completed
          ON runs(project_id, completed_at DESC);
      `);

      database.exec("PRAGMA user_version = 1;");
      database.exec("COMMIT;");
    } catch (error) {
      database.exec("ROLLBACK;");
      database.close();
      throw error;
    }
  }

  const migratedVersion = database.prepare(
    "PRAGMA user_version"
  ).get().user_version;

  if (migratedVersion < 2) {
    database.exec("BEGIN IMMEDIATE;");

    try {
      database.exec(`
        DROP INDEX IF EXISTS idx_runs_project_completed;

        CREATE INDEX IF NOT EXISTS idx_runs_project_completed_run
          ON runs(project_id, completed_at DESC, run_id DESC);

        CREATE INDEX IF NOT EXISTS idx_runs_project_branch_completed_run
          ON runs(project_id, branch, completed_at DESC, run_id DESC);

        PRAGMA user_version = 2;
      `);
      database.exec("COMMIT;");
    } catch (error) {
      database.exec("ROLLBACK;");
      database.close();
      throw error;
    }
  }

  const latestVersion = database.prepare("PRAGMA user_version").get().user_version;
  if (latestVersion < 3) {
    database.exec("BEGIN IMMEDIATE;");
    try {
      database.exec(`
        CREATE TABLE IF NOT EXISTS test_suites (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(project_id, name),
          FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS test_cases (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          suite_id TEXT,
          case_key TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          preconditions TEXT NOT NULL DEFAULT '',
          steps_json TEXT NOT NULL DEFAULT '[]',
          expected_result TEXT NOT NULL DEFAULT '',
          priority TEXT NOT NULL DEFAULT 'medium',
          tags_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          archived_at TEXT,
          UNIQUE(project_id, case_key),
          FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
          FOREIGN KEY(suite_id) REFERENCES test_suites(id) ON DELETE SET NULL
        );

        CREATE INDEX IF NOT EXISTS idx_test_cases_project_suite
          ON test_cases(project_id, suite_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS test_plans (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'draft',
          starts_on TEXT,
          due_on TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS test_plan_cases (
          plan_id TEXT NOT NULL,
          case_id TEXT NOT NULL,
          added_at TEXT NOT NULL,
          PRIMARY KEY(plan_id, case_id),
          FOREIGN KEY(plan_id) REFERENCES test_plans(id) ON DELETE CASCADE,
          FOREIGN KEY(case_id) REFERENCES test_cases(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS test_executions (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          plan_id TEXT,
          case_id TEXT NOT NULL,
          status TEXT NOT NULL,
          tester TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          evidence_json TEXT NOT NULL DEFAULT '[]',
          executed_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
          FOREIGN KEY(plan_id) REFERENCES test_plans(id) ON DELETE SET NULL,
          FOREIGN KEY(case_id) REFERENCES test_cases(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_test_executions_project_date
          ON test_executions(project_id, executed_at DESC);

        CREATE TABLE IF NOT EXISTS audit_events (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          actor TEXT NOT NULL,
          action TEXT NOT NULL,
          resource_type TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          payload_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_audit_events_project_date
          ON audit_events(project_id, created_at DESC);

        PRAGMA user_version = 3;
      `);
      database.exec("COMMIT;");
    } catch (error) {
      database.exec("ROLLBACK;");
      database.close();
      throw error;
    }
  }

  const indexedVersion = database.prepare("PRAGMA user_version").get().user_version;
  if (indexedVersion < 4) {
    database.exec("BEGIN IMMEDIATE;");
    try {
      database.exec(`
        ALTER TABLE runs ADD COLUMN status TEXT NOT NULL DEFAULT 'inconclusive';
        ALTER TABLE runs ADD COLUMN summary_json TEXT NOT NULL DEFAULT '{}';
        ALTER TABLE runs ADD COLUMN evidence_hash TEXT NOT NULL DEFAULT '';
      `);

      const legacyRuns = database.prepare(
        "SELECT project_id, run_id, payload_json FROM runs"
      ).all();
      const updateRunIndex = database.prepare(`
        UPDATE runs SET status = ?, summary_json = ?, evidence_hash = ?
        WHERE project_id = ? AND run_id = ?
      `);
      const emptySummary = {
        total: 0, passed: 0, failed: 0, skipped: 0,
        timedOut: 0, interrupted: 0, durationMs: 0, passRate: 0
      };

      for (const row of legacyRuns) {
        let status = "inconclusive";
        let summary = emptySummary;
        let evidenceHash = "";
        try {
          const parsed = JSON.parse(row.payload_json);
          const validation = validateTestRun(parsed);
          if (validation.valid) {
            status = validation.data.status;
            summary = summarizeRun(validation.data);
            evidenceHash = hashEvidence(validation.data).digest;
          }
        } catch {
        }
        updateRunIndex.run(status, JSON.stringify(summary), evidenceHash, row.project_id, row.run_id);
      }

      database.exec("PRAGMA user_version = 4;");
      database.exec("COMMIT;");
    } catch (error) {
      database.exec("ROLLBACK;");
      database.close();
      throw error;
    }
  }

  const findProjectById = database.prepare(
    "SELECT id, name, token_hash, revoked_at FROM projects WHERE id = ?"
  );

  const findProjectByToken = database.prepare(
    "SELECT id, name FROM projects WHERE token_hash = ? AND revoked_at IS NULL"
  );

  const insertProject = database.prepare(`
    INSERT INTO projects (id, name, token_hash, created_at)
    VALUES (?, ?, ?, ?)
  `);

  const rotateProject = database.prepare(`
    UPDATE projects SET token_hash = ?, revoked_at = NULL WHERE id = ?
  `);

  const revokeProject = database.prepare(`
    UPDATE projects SET revoked_at = ? WHERE id = ?
  `);

  const insertRun = database.prepare(`
    INSERT INTO runs (
      project_id, run_id, schema_version, commit_sha, branch,
      started_at, completed_at, result_count, status, summary_json,
      evidence_hash, payload_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const findRun = database.prepare(`
    SELECT payload_json, created_at
    FROM runs
    WHERE project_id = ? AND run_id = ?
  `);

  const listRuns = database.prepare(`
    SELECT run_id, commit_sha, branch, started_at, completed_at,
           result_count, status, summary_json, evidence_hash, created_at
    FROM runs
    WHERE project_id = ?
    ORDER BY completed_at DESC, run_id DESC
    LIMIT ?
  `);

  const listRunsBefore = database.prepare(`
    SELECT run_id, commit_sha, branch, started_at, completed_at,
           result_count, status, summary_json, evidence_hash, created_at
    FROM runs
    WHERE project_id = ?
      AND (
        completed_at < ?
        OR (completed_at = ? AND run_id < ?)
      )
    ORDER BY completed_at DESC, run_id DESC
    LIMIT ?
  `);

  const findRunCursor = database.prepare(`
    SELECT run_id, completed_at
    FROM runs
    WHERE project_id = ? AND run_id = ?
  `);

  const deleteRun = database.prepare(`
    DELETE FROM runs
    WHERE project_id = ? AND run_id = ?
  `);

  const findPreviousRun = database.prepare(`
    SELECT payload_json
    FROM runs
    WHERE project_id = ?
      AND branch = ?
      AND (
        completed_at < ?
        OR (completed_at = ? AND run_id < ?)
      )
    ORDER BY completed_at DESC, run_id DESC
    LIMIT 1
  `);

  function isAdmin(request) {
    const configuredSecret = process.env.TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY;
    if (!configuredSecret || !/^[\x21-\x7e]{24,256}$/.test(configuredSecret)) return false;

    const supplied = bearerToken(request);
    if (!supplied) return false;

    return safeEqual(sha256(supplied), sha256(configuredSecret));
  }

  const adminFailures = new Map();
  const ADMIN_FAILURE_LIMIT = 30;
  const ADMIN_WINDOW_MS = 15 * 60 * 1000;

  function requireAdmin(request, response, sendJson) {
    const key = request.socket.remoteAddress || "unknown";
    const now = Date.now();
    let entry = adminFailures.get(key);

    if (!entry || now - entry.startedAt >= ADMIN_WINDOW_MS) {
      entry = { startedAt: now, count: 0 };
    }

    if (entry.count >= ADMIN_FAILURE_LIMIT) {
      const remaining = Math.max(
        1,
        Math.ceil((ADMIN_WINDOW_MS - (now - entry.startedAt)) / 1000)
      );

      sendJson(response, 429, {
        error: "Too many failed administrator authentication attempts.",
        retryAfterSeconds: remaining
      }, {
        "Retry-After": String(remaining)
      });

      return false;
    }

    if (isAdmin(request)) {
      adminFailures.delete(key);
      return true;
    }

    entry.count += 1;
    adminFailures.set(key, entry);

    if (adminFailures.size > 10000) {
      for (const [address, failure] of adminFailures) {
        if (now - failure.startedAt >= ADMIN_WINDOW_MS) {
          adminFailures.delete(address);
        }
      }

      if (adminFailures.size > 10000) {
        const oldestAddress = adminFailures.keys().next().value;
        if (oldestAddress !== undefined) adminFailures.delete(oldestAddress);
      }
    }

    sendJson(response, 401, {
      error: "Invalid administrator credentials."
    });

    return false;
  }

  function authenticateProject(request) {
    const token = bearerToken(request);
    if (!token) return null;

    const project = findProjectByToken.get(sha256(token));
    return project ?? null;
  }

  function jsonError(sendJson, response, status, error) {
    sendJson(response, status, { error });
  }

  async function handle(request, response, url, sendJson, readJson) {
    const prefix = "/api/test-evidence-release-gate";

    if (!url.pathname.startsWith(prefix)) return false;

    try {
      if (request.method === "POST" && url.pathname === `${prefix}/projects`) {
        if (!process.env.TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY ||
            process.env.TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY.length < 24) {
          jsonError(sendJson, response, 503, "Project administration is not configured.");
          return true;
        }

        if (!requireAdmin(request, response, sendJson)) {
          return true;
        }

        const payload = await readJson(request);

        if (
          !isRecord(payload) ||
          !hasOnlyKeys(payload, new Set(["name"])) ||
          !validString(payload.name, 100) ||
          payload.name.trim().length < 2
        ) {
          jsonError(sendJson, response, 400, "Project name must contain between 2 and 100 characters.");
          return true;
        }

        const projectId = randomUUID();
        const credential = makeCredential();
        const now = new Date().toISOString();

        insertProject.run(
          projectId,
          payload.name.trim(),
          sha256(credential),
          now
        );

        sendJson(response, 201, {
          projectId,
          name: payload.name.trim(),
          credential,
          createdAt: now,
          credentialNotice: "Store this credential securely. It will not be shown again."
        });
        return true;
      }

      const rotateMatch = url.pathname.match(
        /^\/api\/test-evidence-release-gate\/projects\/([0-9a-f-]{36})\/rotate$/
      );

      if (request.method === "POST" && rotateMatch) {
        if (!requireAdmin(request, response, sendJson)) {
          return true;
        }

        const project = findProjectById.get(rotateMatch[1]);

        if (!project) {
          jsonError(sendJson, response, 404, "Project not found.");
          return true;
        }

        const credential = makeCredential();
        rotateProject.run(sha256(credential), project.id);

        sendJson(response, 200, {
          projectId: project.id,
          credential,
          credentialNotice: "The previous credential is no longer valid. Store this credential securely."
        });
        return true;
      }

      const revokeMatch = url.pathname.match(
        /^\/api\/test-evidence-release-gate\/projects\/([0-9a-f-]{36})\/credential$/
      );

      if (request.method === "DELETE" && revokeMatch) {
        if (!requireAdmin(request, response, sendJson)) {
          return true;
        }

        const project = findProjectById.get(revokeMatch[1]);

        if (!project) {
          jsonError(sendJson, response, 404, "Project not found.");
          return true;
        }

        revokeProject.run(new Date().toISOString(), project.id);

        sendJson(response, 200, {
          projectId: project.id,
          credentialRevoked: true
        });
        return true;
      }

      if (request.method === "POST" && url.pathname === `${prefix}/runs`) {
        const project = authenticateProject(request);

        if (!project) {
          jsonError(sendJson, response, 401, "A valid project credential is required.");
          return true;
        }

        const payload = await readJson(request, MAX_RUN_BODY_SIZE);
        const validation = validateTestRun(payload);

        if (!validation.valid) {
          sendJson(response, 400, {
            error: "Test run validation failed.",
            issues: validation.issues
          });
          return true;
        }

        if (payload.projectId !== project.id) {
          jsonError(sendJson, response, 403, "The submitted project ID does not match the authenticated project.");
          return true;
        }

        if (findRun.get(project.id, payload.runId)) {
          jsonError(sendJson, response, 409, "This run has already been submitted.");
          return true;
        }

        const now = new Date().toISOString();

        const runSummary = summarizeRun(payload);
        const evidenceDigest = hashEvidence(payload).digest;
        insertRun.run(
          project.id,
          payload.runId,
          payload.schemaVersion,
          payload.commitSha,
          payload.branch,
          payload.startedAt,
          payload.completedAt,
          payload.results.length,
          payload.status,
          JSON.stringify(runSummary),
          evidenceDigest,
          JSON.stringify(payload),
          now
        );

        sendJson(response, 201, {
          accepted: true,
          projectId: project.id,
          runId: payload.runId,
          resultCount: payload.results.length,
          status: payload.status,
          summary: runSummary,
          evidenceHash: { algorithm: "sha256", digest: evidenceDigest, canonicalization: "test-evidence-release-gate-json-v1" },
          createdAt: now
        });
        return true;
      }

      if (request.method === "GET" && url.pathname === `${prefix}/runs`) {
        const project = authenticateProject(request);

        if (!project) {
          jsonError(sendJson, response, 401, "A valid project credential is required.");
          return true;
        }

        const allowedQueryKeys = new Set(["limit", "before"]);
        const queryKeys = [...url.searchParams.keys()];

        if (
          queryKeys.some((key) => !allowedQueryKeys.has(key)) ||
          ["limit", "before"].some(
            (key) => url.searchParams.getAll(key).length > 1
          )
        ) {
          jsonError(sendJson, response, 400, "Invalid run history query parameters.");
          return true;
        }

        const limitValue = url.searchParams.get("limit");
        const limit = limitValue === null ? 100 : Number(limitValue);

        if (
          (limitValue !== null && !/^\d+$/.test(limitValue)) ||
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > 100
        ) {
          jsonError(sendJson, response, 400, "Run history limit must be an integer between 1 and 100.");
          return true;
        }

        const cursor = url.searchParams.get("before");
        let rows;

        if (cursor === null) {
          rows = listRuns.all(project.id, limit + 1);
        } else {
          if (!validString(cursor, MAX_STRING)) {
            jsonError(sendJson, response, 400, "Invalid run history cursor.");
            return true;
          }

          const cursorRow = findRunCursor.get(project.id, cursor);

          if (!cursorRow) {
            jsonError(sendJson, response, 400, "Run history cursor was not found for this project.");
            return true;
          }

          rows = listRunsBefore.all(
            project.id,
            cursorRow.completed_at,
            cursorRow.completed_at,
            cursorRow.run_id,
            limit + 1
          );
        }

        const hasMore = rows.length > limit;
        const runs = rows.slice(0, limit).map((row) => {
          let summary;
          try { summary = JSON.parse(row.summary_json); }
          catch { summary = null; }
          const { summary_json, evidence_hash, ...metadata } = row;
          return {
            ...metadata,
            summary,
            evidenceHash: evidence_hash
              ? { algorithm: "sha256", digest: evidence_hash, canonicalization: "test-evidence-release-gate-json-v1" }
              : null
          };
        });

        sendJson(response, 200, {
          projectId: project.id,
          limit,
          nextCursor: hasMore ? runs[runs.length - 1].run_id : null,
          runs
        });
        return true;
      }

      const analyticsMatch = url.pathname.match(
        /^\/api\/test-evidence-release-gate\/runs\/([^/]+)\/(summary|comparison|evaluate)$/
      );

      if (analyticsMatch) {
        const project = authenticateProject(request);

        if (!project) {
          jsonError(sendJson, response, 401, "A valid project credential is required.");
          return true;
        }

        let runId;

        try {
          runId = decodeURIComponent(analyticsMatch[1]);
        } catch {
          jsonError(sendJson, response, 400, "Invalid run identifier.");
          return true;
        }

        const row = findRun.get(project.id, runId);

        if (!row) {
          jsonError(sendJson, response, 404, "Run not found.");
          return true;
        }

        const run = JSON.parse(row.payload_json);
        const action = analyticsMatch[2];

        if (action === "summary" && request.method === "GET") {
          sendJson(response, 200, {
            runId: run.runId,
            projectId: project.id,
            summary: summarizeRun(run),
            evidenceHash: hashEvidence(run)
          });
          return true;
        }

        if (action === "comparison" && request.method === "GET") {
          const previousRow = findPreviousRun.get(
            project.id,
            run.branch,
            run.completedAt,
            run.completedAt,
            run.runId
          );

          if (!previousRow) {
            sendJson(response, 200, {
              comparable: false,
              baselineRunId: null,
              currentRunId: run.runId,
              reason: "No earlier run is available for this project."
            });
            return true;
          }

          const baseline = JSON.parse(previousRow.payload_json);

          sendJson(response, 200, compareRuns(baseline, run));
          return true;
        }

        if (action === "evaluate" && request.method === "POST") {
          const payload = await readJson(request);
          let policy;

          try {
            policy = normalizeReleasePolicy(payload);
          } catch {
            jsonError(sendJson, response, 400, "Invalid release policy.");
            return true;
          }

          let newFailureCount = 0;
          let baselineAvailable = false;

          if (policy.failOnNewFailures) {
            const previousRow = findPreviousRun.get(
              project.id,
              run.branch,
              run.completedAt,
              run.completedAt,
              run.runId
            );

            if (!previousRow) {
              sendJson(response, 200, {
                runId: run.runId,
                baselineAvailable: false,
                outcome: "inconclusive",
                reasons: [
                  "A previous run is required to evaluate new test failures."
                ],
                evidenceHash: hashEvidence(run),
                baselineHash: null,
                policyHash: hashJsonValue(policy),
                decisionHash: hashReleaseDecision({
                  evidenceHash: hashEvidence(run).digest,
                  baselineHash: null,
                  policyHash: hashJsonValue(policy).digest,
                  outcome: "inconclusive",
                  reasons: ["A previous run is required to evaluate new test failures."]
                })
              });
              return true;
            }

            const baseline = JSON.parse(previousRow.payload_json);
            const comparison = compareRuns(baseline, run);
            newFailureCount = comparison.newFailures.length;
            baselineAvailable = true;
          }

          const policyResult = evaluateReleasePolicy(
            run,
            policy,
            newFailureCount
          );

          const evidenceHash = hashEvidence(run);
          const baselineRow = baselineAvailable
            ? findPreviousRun.get(project.id, run.branch, run.completedAt, run.completedAt, run.runId)
            : null;
          const baselineHash = baselineRow ? hashEvidence(JSON.parse(baselineRow.payload_json)) : null;
          const policyHash = hashJsonValue(policy);
          const decisionHash = hashReleaseDecision({
            evidenceHash: evidenceHash.digest,
            baselineHash: baselineHash?.digest ?? null,
            policyHash: policyHash.digest,
            outcome: policyResult.outcome,
            reasons: policyResult.reasons
          });
          sendJson(response, 200, {
            runId: run.runId,
            baselineAvailable,
            newFailureCount,
            policy,
            evidenceHash,
            baselineHash,
            policyHash,
            decisionHash,
            ...policyResult
          });
          return true;
        }
        jsonError(sendJson, response, 405, "Method not allowed for this analytics route.");
        return true;
      }
      const runMatch = url.pathname.match(
        /^\/api\/test-evidence-release-gate\/runs\/([^/]+)$/
      );

      if (request.method === "DELETE" && runMatch) {
        const project = authenticateProject(request);

        if (!project) {
          jsonError(sendJson, response, 401, "A valid project credential is required.");
          return true;
        }

        let runId;

        try {
          runId = decodeURIComponent(runMatch[1]);
        } catch {
          jsonError(sendJson, response, 400, "Invalid run identifier.");
          return true;
        }

        const result = deleteRun.run(project.id, runId);

        if (result.changes === 0) {
          jsonError(sendJson, response, 404, "Run not found.");
          return true;
        }

        sendJson(response, 200, {
          runId,
          deleted: true
        });
        return true;
      }

      if (request.method === "GET" && runMatch) {
        const project = authenticateProject(request);

        if (!project) {
          jsonError(sendJson, response, 401, "A valid project credential is required.");
          return true;
        }

        let runId;

        try {
          runId = decodeURIComponent(runMatch[1]);
        } catch {
          jsonError(sendJson, response, 400, "Invalid run identifier.");
          return true;
        }

        const row = findRun.get(project.id, runId);

        if (!row) {
          jsonError(sendJson, response, 404, "Run not found.");
          return true;
        }

        const run = JSON.parse(row.payload_json);
        sendJson(response, 200, {
          run,
          evidenceHash: hashEvidence(run),
          createdAt: row.created_at
        });
        return true;
      }

      jsonError(sendJson, response, 404, "Test Evidence Release Gate route not found.");
      return true;
    } catch (error) {
      if (error?.code === "ERR_SQLITE_ERROR" &&
          String(error.message).includes("UNIQUE constraint failed")) {
        jsonError(sendJson, response, 409, "This run has already been submitted.");
        return true;
      }

      if (
        error instanceof Error &&
        Number.isInteger(error.status) &&
        error.status >= 400 &&
        error.status < 500
      ) {
        if (error.closeConnection) {
          response.shouldKeepAlive = false;
          response.once("finish", () => {
            if (!request.socket.destroyed) request.socket.destroy();
          });
        }

        sendJson(
          response,
          error.status,
          { error: error.message },
          error.closeConnection ? { "Connection": "close" } : {}
        );
        return true;
      }

      process.stderr.write(
        `Test Evidence Release Gate request failed: ${error instanceof Error ? error.message : "Unknown error"}\n`
      );

      jsonError(sendJson, response, 500, "Internal server error.");
      return true;
    }
  }

  return {
    handle,
    close() {
      database.close();
    }
  };
}