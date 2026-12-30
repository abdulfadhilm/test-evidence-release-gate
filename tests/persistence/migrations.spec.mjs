import assert from "node:assert/strict";
import * as sqlite from "node:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createTestEvidenceReleaseGateService } from "../../app/service.mjs";

const Database = sqlite.Database ?? sqlite.DatabaseSync;

const legacySchema = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  );

  CREATE TABLE runs (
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
`;

async function withDatabase(callback) {
  const directory = await mkdtemp(
    path.join(tmpdir(), "test-evidence-release-gate-migration-")
  );
  const databasePath = path.join(directory, "test-evidence-release-gate.sqlite");
  const previousPath = process.env.TEST_EVIDENCE_RELEASE_GATE_DB_PATH;

  try {
    process.env.TEST_EVIDENCE_RELEASE_GATE_DB_PATH = databasePath;
    await callback(databasePath);
  } finally {
    if (previousPath === undefined) {
      delete process.env.TEST_EVIDENCE_RELEASE_GATE_DB_PATH;
    } else {
      process.env.TEST_EVIDENCE_RELEASE_GATE_DB_PATH = previousPath;
    }

    await rm(directory, { recursive: true, force: true });
  }
}

test("upgrades a version-zero legacy database without losing existing records", async () => {
  await withDatabase((databasePath) => {
    const legacy = new Database(databasePath);

    try {
      legacy.exec(legacySchema);

      legacy.prepare(`
        INSERT INTO projects (id, name, token_hash, created_at)
        VALUES (?, ?, ?, ?)
      `).run(
        "legacy-project-001",
        "Legacy Project",
        "existing-token-hash",
        "2026-01-01T00:00:00.000Z"
      );

      legacy.prepare(`
        INSERT INTO runs (
          project_id, run_id, schema_version, commit_sha, branch,
          started_at, completed_at, result_count, payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        "legacy-project-001",
        "legacy-run-001",
        "1.0",
        "a".repeat(40),
        "main",
        "2026-01-01T00:00:00.000Z",
        "2026-01-01T00:01:00.000Z",
        1,
        JSON.stringify({ runId: "legacy-run-001" }),
        "2026-01-01T00:01:00.000Z"
      );

      legacy.exec("PRAGMA user_version = 0;");
    } finally {
      legacy.close();
    }

    const service = createTestEvidenceReleaseGateService();

    try {
      const upgraded = new Database(databasePath);

      try {
        assert.equal(
          upgraded.prepare("PRAGMA user_version").get().user_version,
          4
        );

        assert.equal(
          upgraded.prepare("SELECT COUNT(*) AS count FROM projects").get().count,
          1
        );

        assert.equal(
          upgraded.prepare("SELECT COUNT(*) AS count FROM runs").get().count,
          1
        );

        assert.equal(
          upgraded.prepare("SELECT name FROM projects WHERE id = ?")
            .get("legacy-project-001").name,
          "Legacy Project"
        );

        assert.equal(
          upgraded.prepare("SELECT run_id FROM runs WHERE project_id = ?")
            .get("legacy-project-001").run_id,
          "legacy-run-001"
        );
        const legacyMetadata = upgraded.prepare(
          "SELECT status, summary_json, evidence_hash FROM runs WHERE project_id = ? AND run_id = ?"
        ).get("legacy-project-001", "legacy-run-001");
        assert.equal(legacyMetadata.status, "inconclusive");
        assert.equal(JSON.parse(legacyMetadata.summary_json).total, 0);
        assert.equal(legacyMetadata.evidence_hash, "");

        const index = upgraded.prepare(`
          SELECT name FROM sqlite_master
          WHERE type = 'index' AND name = 'idx_runs_project_completed_run'
        `).get();
        const branchIndex = upgraded.prepare(`
          SELECT name FROM sqlite_master
          WHERE type = 'index' AND name = 'idx_runs_project_branch_completed_run'
        `).get();

        assert.ok(index);
        assert.ok(branchIndex);
        assert.ok(upgraded.prepare(`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'test_cases'
        `).get());
        assert.ok(upgraded.prepare(`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'test_executions'
        `).get());
        assert.ok(upgraded.prepare(`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'audit_events'
        `).get());

        assert.equal(
          upgraded.prepare("PRAGMA quick_check").get().quick_check,
          "ok"
        );
      } finally {
        upgraded.close();
      }
    } finally {
      service.close();
    }
  });

  console.log("Verified: legacy project and run records survived migration.");
  console.log("Verified: schema version upgraded from 0 to 4.");
  console.log("Verified: history and branch indexes were created.");
});

test("upgrades version-one databases with existing run history", async () => {
  await withDatabase((databasePath) => {
    const versionOne = new Database(databasePath);

    try {
      versionOne.exec(legacySchema);
      versionOne.exec(`
        CREATE INDEX idx_runs_project_completed
          ON runs(project_id, completed_at DESC);
        PRAGMA user_version = 1;
      `);
      versionOne.prepare(`
        INSERT INTO projects (id, name, token_hash, created_at)
        VALUES (?, ?, ?, ?)
      `).run(
        "version-one-project",
        "Version One Project",
        "existing-token-hash",
        "2026-01-01T00:00:00.000Z"
      );
      versionOne.prepare(`
        INSERT INTO runs (
          project_id, run_id, schema_version, commit_sha, branch,
          started_at, completed_at, result_count, payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        "version-one-project",
        "version-one-run",
        "2.0",
        "b".repeat(40),
        "main",
        "2026-01-01T00:00:00.000Z",
        "2026-01-01T00:01:00.000Z",
        1,
        JSON.stringify({ runId: "version-one-run" }),
        "2026-01-01T00:01:00.000Z"
      );
    } finally {
      versionOne.close();
    }

    const service = createTestEvidenceReleaseGateService();

    try {
      const upgraded = new Database(databasePath);

      try {
        assert.equal(
          upgraded.prepare("PRAGMA user_version").get().user_version,
          4
        );
        assert.equal(
          upgraded.prepare("SELECT run_id FROM runs WHERE project_id = ?")
            .get("version-one-project").run_id,
          "version-one-run"
        );
        assert.ok(upgraded.prepare(`
          SELECT name FROM sqlite_master
          WHERE type = 'index' AND name = 'idx_runs_project_completed_run'
        `).get());
        assert.ok(upgraded.prepare(`
          SELECT name FROM sqlite_master
          WHERE type = 'index' AND name = 'idx_runs_project_branch_completed_run'
        `).get());
        assert.equal(upgraded.prepare("PRAGMA quick_check").get().quick_check, "ok");
      } finally {
        upgraded.close();
      }
    } finally {
      service.close();
    }
  });
});

test("upgrades version-two databases to shared test management without losing run history", async () => {
  await withDatabase((databasePath) => {
    const versionTwo = new Database(databasePath);
    try {
      versionTwo.exec(legacySchema);
      versionTwo.exec(`
        CREATE INDEX idx_runs_project_completed_run
          ON runs(project_id, completed_at DESC, run_id DESC);
        CREATE INDEX idx_runs_project_branch_completed_run
          ON runs(project_id, branch, completed_at DESC, run_id DESC);
        PRAGMA user_version = 2;
      `);
      versionTwo.prepare(`
        INSERT INTO projects (id, name, token_hash, created_at)
        VALUES (?, ?, ?, ?)
      `).run("version-two-project", "Version Two Project", "existing-hash", "2026-01-01T00:00:00.000Z");
      const legacyEvidence = {
        schemaVersion: "2.0", status: "passed", runId: "version-two-run",
        projectId: "version-two-project", commitSha: "c".repeat(40), branch: "main",
        startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:01:00.000Z",
        results: [{ testId: "legacy-test", title: "Legacy test", file: "legacy.spec.js", project: "chromium", status: "passed", durationMs: 50, retry: 0 }]
      };
      versionTwo.prepare(`
        INSERT INTO runs (project_id, run_id, schema_version, commit_sha, branch, started_at, completed_at, result_count, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run("version-two-project", "version-two-run", "2.0", "c".repeat(40), "main", "2026-01-01T00:00:00.000Z", "2026-01-01T00:01:00.000Z", 1, JSON.stringify(legacyEvidence), "2026-01-01T00:01:00.000Z");
    } finally {
      versionTwo.close();
    }

    const service = createTestEvidenceReleaseGateService();
    try {
      const upgraded = new Database(databasePath);
      try {
        assert.equal(upgraded.prepare("PRAGMA user_version").get().user_version, 4);
        assert.equal(upgraded.prepare("SELECT run_id FROM runs WHERE project_id = ?").get("version-two-project").run_id, "version-two-run");
        const indexedRun = upgraded.prepare("SELECT status, summary_json, evidence_hash FROM runs WHERE project_id = ? AND run_id = ?").get("version-two-project", "version-two-run");
        assert.equal(indexedRun.status, "passed");
        assert.equal(JSON.parse(indexedRun.summary_json).passed, 1);
        assert.match(indexedRun.evidence_hash, /^[a-f0-9]{64}$/);
        for (const table of ["test_suites", "test_cases", "test_plans", "test_plan_cases", "test_executions", "audit_events"]) {
          assert.ok(upgraded.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table), `${table} table should exist`);
        }
        assert.equal(upgraded.prepare("PRAGMA quick_check").get().quick_check, "ok");
      } finally {
        upgraded.close();
      }
    } finally {
      service.close();
    }
  });
});

test("rejects a database created by a newer unsupported schema version", async () => {
  await withDatabase((databasePath) => {
    const future = new Database(databasePath);

    try {
      future.exec(`
        CREATE TABLE future_data (
          id TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        INSERT INTO future_data (id, value)
        VALUES ('preserve-me', 'future-version-data');

        PRAGMA user_version = 99;
      `);
    } finally {
      future.close();
    }

    assert.throws(
      () => createTestEvidenceReleaseGateService(),
      /Database schema version 99 is newer than supported version 4/
    );

    const verification = new Database(databasePath);

    try {
      assert.equal(
        verification.prepare("PRAGMA user_version").get().user_version,
        99
      );

      assert.equal(
        verification.prepare(
          "SELECT value FROM future_data WHERE id = ?"
        ).get("preserve-me").value,
        "future-version-data"
      );

      const projectsTable = verification.prepare(`
        SELECT name FROM sqlite_master
        WHERE type = 'table' AND name = 'projects'
      `).get();

      assert.equal(projectsTable, undefined);

      assert.equal(
        verification.prepare("PRAGMA quick_check").get().quick_check,
        "ok"
      );
    } finally {
      verification.close();
    }
  });

  console.log("Verified: unsupported future schema was rejected.");
  console.log("Verified: existing future-version data was preserved.");
  console.log("Verified: no Test Evidence Release Gate tables were added.");
});

test("rolls back all migration changes when a migration statement fails", async () => {
  await withDatabase((databasePath) => {
    const brokenLegacy = new Database(databasePath);

    try {
      brokenLegacy.exec(`
        CREATE VIEW runs AS SELECT 1 AS placeholder;
        PRAGMA user_version = 0;
      `);
    } finally {
      brokenLegacy.close();
    }

    assert.throws(
      () => createTestEvidenceReleaseGateService(),
      /views may not be indexed/i
    );

    const verification = new Database(databasePath);

    try {
      assert.equal(
        verification.prepare("PRAGMA user_version").get().user_version,
        0
      );

      const projectsTable = verification.prepare(`
        SELECT name FROM sqlite_master
        WHERE type = 'table' AND name = 'projects'
      `).get();

      assert.equal(projectsTable, undefined);

      const runsView = verification.prepare(`
        SELECT name FROM sqlite_master
        WHERE type = 'view' AND name = 'runs'
      `).get();

      assert.ok(runsView);

      assert.equal(
        verification.prepare("PRAGMA quick_check").get().quick_check,
        "ok"
      );

      verification.exec(`
        CREATE TABLE rollback_probe (
          id INTEGER PRIMARY KEY
        );
      `);
    } finally {
      verification.close();
    }
  });

  console.log("Verified: failed migration was rejected.");
  console.log("Verified: partially created projects table was rolled back.");
  console.log("Verified: schema version remained 0.");
  console.log("Verified: pre-existing view was preserved.");
  console.log("Verified: database remained accessible.");
});