import { test, expect } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import { createTestRun } from "../core/fixture.js";

const ADMIN_KEY = "test-evidence-release-gate-test-admin-key";

async function createProject(request: APIRequestContext, name = "Ingestion Test Project") {
  const response = await request.post("/api/test-evidence-release-gate/projects", {
    headers: {
      Authorization: `Bearer ${ADMIN_KEY}`
    },
    data: { name }
  });

  expect(response.status()).toBe(201);
  return response.json();
}

function projectHeaders(credential: string) {
  return {
    Authorization: `Bearer ${credential}`
  };
}

function makeRun(projectId: string, runId = `run-${crypto.randomUUID()}`) {
  return createTestRun({
    projectId,
    runId
  });
}


test("accepts a valid run larger than one mebibyte", async ({ request }) => {
  const project = await createProject(request, "Large Evidence Project");
  const now = new Date().toISOString();
  const run = {
    schemaVersion: "2.0",
    status: "passed",
    runId: `large-${crypto.randomUUID()}`,
    projectId: project.projectId,
    commitSha: "a".repeat(40),
    branch: "main",
    startedAt: now,
    completedAt: now,
    results: Array.from({ length: 10000 }, (_, index) => ({
      testId: `large-test-${index}`,
      title: `Generated test case ${index} with enough descriptive text to exercise realistic evidence size`,
      file: "tests/generated/test-evidence-release-gate-large-evidence.spec.ts",
      project: "chromium",
      status: "passed",
      durationMs: 5,
      retry: 0
    }))
  };

  const payload = JSON.stringify(run);
  expect(Buffer.byteLength(payload, "utf8")).toBeGreaterThan(1024 * 1024);

  const response = await request.post("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential),
    data: run
  });

  expect(response.status()).toBe(201);
  await expect(response.json()).resolves.toMatchObject({
    accepted: true,
    projectId: project.projectId,
    runId: run.runId,
    resultCount: 10000
  });
});


test("paginates run history with a project-scoped cursor", async ({ request }) => {
  const project = await createProject(request, "Run History Pagination Project");

  for (let index = 0; index < 3; index += 1) {
    const timestamp = `2026-12-24T10:0${index}:00.000Z`;
    const run = createTestRun({
      projectId: project.projectId,
      runId: `pagination-${index}`,
      startedAt: timestamp,
      completedAt: timestamp
    });
    await request.post("/api/test-evidence-release-gate/runs", {
      headers: projectHeaders(project.credential),
      data: run
    }).then((response) => expect(response.status()).toBe(201));
  }

  const firstPageResponse = await request.get(
    "/api/test-evidence-release-gate/runs?limit=2",
    { headers: projectHeaders(project.credential) }
  );
  expect(firstPageResponse.status()).toBe(200);
  const firstPage = await firstPageResponse.json();

  expect(firstPage.runs.map((run: { run_id: string }) => run.run_id)).toEqual([
    "pagination-2",
    "pagination-1"
  ]);
  expect(firstPage.nextCursor).toBe("pagination-1");

  const secondPageResponse = await request.get(
    `/api/test-evidence-release-gate/runs?limit=2&before=${encodeURIComponent(firstPage.nextCursor)}`,
    { headers: projectHeaders(project.credential) }
  );
  expect(secondPageResponse.status()).toBe(200);
  const secondPage = await secondPageResponse.json();

  expect(secondPage.runs.map((run: { run_id: string }) => run.run_id)).toEqual([
    "pagination-0"
  ]);
  expect(secondPage.nextCursor).toBeNull();
});

test("rejects invalid run history pagination parameters", async ({ request }) => {
  const project = await createProject(request, "Invalid Run History Project");
  const invalidLimit = await request.get("/api/test-evidence-release-gate/runs?limit=101", {
    headers: projectHeaders(project.credential)
  });
  const invalidCursor = await request.get("/api/test-evidence-release-gate/runs?before=unknown-run", {
    headers: projectHeaders(project.credential)
  });

  expect(invalidLimit.status()).toBe(400);
  expect(invalidCursor.status()).toBe(400);
});

test("allows a project to delete its own run evidence", async ({ request }) => {
  const project = await createProject(request, "Run Deletion Project");
  const run = makeRun(project.projectId);
  const headers = projectHeaders(project.credential);
  const upload = await request.post("/api/test-evidence-release-gate/runs", {
    headers,
    data: run
  });
  expect(upload.status()).toBe(201);

  const deletion = await request.delete(
    `/api/test-evidence-release-gate/runs/${run.runId}`,
    { headers }
  );
  expect(deletion.status()).toBe(200);
  await expect(deletion.json()).resolves.toMatchObject({
    runId: run.runId,
    deleted: true
  });

  const detail = await request.get(
    `/api/test-evidence-release-gate/runs/${run.runId}`,
    { headers }
  );
  expect(detail.status()).toBe(404);
});

test("does not allow one project to delete another project's run", async ({ request }) => {
  const owner = await createProject(request, "Run Evidence Owner");
  const other = await createProject(request, "Other Run Evidence Project");
  const run = makeRun(owner.projectId);

  const upload = await request.post("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(owner.credential),
    data: run
  });
  expect(upload.status()).toBe(201);

  const deletion = await request.delete(
    `/api/test-evidence-release-gate/runs/${run.runId}`,
    { headers: projectHeaders(other.credential) }
  );
  expect(deletion.status()).toBe(404);

  const ownerDetail = await request.get(
    `/api/test-evidence-release-gate/runs/${run.runId}`,
    { headers: projectHeaders(owner.credential) }
  );
  expect(ownerDetail.status()).toBe(200);
});

test("requires administrator credentials to create a project", async ({ request }) => {
  const response = await request.post("/api/test-evidence-release-gate/projects", {
    data: { name: "Unauthorized Project" }
  });

  expect(response.status()).toBe(401);
});

test("rejects invalid project names", async ({ request }) => {
  const response = await request.post("/api/test-evidence-release-gate/projects", {
    headers: { Authorization: `Bearer ${ADMIN_KEY}` },
    data: { name: " " }
  });

  expect(response.status()).toBe(400);
});

test("creates a project and returns a one-time credential", async ({ request }) => {
  const project = await createProject(request);

  expect(project.projectId).toEqual(expect.any(String));
  expect(project.name).toBe("Ingestion Test Project");
  expect(project.credential).toMatch(/^rp_/);
  expect(project.credentialNotice).toContain("Store this credential");
});

test("rejects ingestion without a project credential", async ({ request }) => {
  const response = await request.post("/api/test-evidence-release-gate/runs", {
    data: makeRun("unknown-project")
  });

  expect(response.status()).toBe(401);
});

test("rejects an invalid result payload", async ({ request }) => {
  const project = await createProject(request);
  const response = await request.post("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential),
    data: { schemaVersion: "invalid" }
  });

  expect(response.status()).toBe(400);
  await expect(response.json()).resolves.toMatchObject({
    error: "Test run validation failed."
  });
});

test("rejects a run that claims another project identity", async ({ request }) => {
  const project = await createProject(request);
  const response = await request.post("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential),
    data: makeRun("another-project")
  });

  expect(response.status()).toBe(403);
});

test("accepts and stores a valid test run", async ({ request }) => {
  const project = await createProject(request);
  const run = makeRun(project.projectId);

  const response = await request.post("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential),
    data: run
  });

  expect(response.status()).toBe(201);
  await expect(response.json()).resolves.toMatchObject({
    accepted: true,
    projectId: project.projectId,
    runId: run.runId,
    resultCount: run.results.length
  });
});

test("rejects duplicate run submissions", async ({ request }) => {
  const project = await createProject(request);
  const run = makeRun(project.projectId);

  const first = await request.post("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential),
    data: run
  });

  expect(first.status()).toBe(201);

  const second = await request.post("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential),
    data: run
  });

  expect(second.status()).toBe(409);
});

test("returns authenticated project run history", async ({ request }) => {
  const project = await createProject(request);
  const run = makeRun(project.projectId);

  const upload = await request.post("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential),
    data: run
  });

  expect(upload.status()).toBe(201);

  const response = await request.get("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential)
  });

  expect(response.status()).toBe(200);

  const history = await response.json();
  expect(history.projectId).toBe(project.projectId);
  expect(history.runs).toHaveLength(1);
  expect(history.runs[0].run_id).toBe(run.runId);
});

test("returns the complete stored run", async ({ request }) => {
  const project = await createProject(request);
  const run = makeRun(project.projectId);

  const upload = await request.post("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential),
    data: run
  });

  expect(upload.status()).toBe(201);

  const response = await request.get(
    `/api/test-evidence-release-gate/runs/${encodeURIComponent(run.runId)}`,
    { headers: projectHeaders(project.credential) }
  );

  expect(response.status()).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
    run: {
      runId: run.runId,
      projectId: project.projectId,
      results: run.results
    }
  });
});

test("prevents one project from reading another project's runs", async ({ request }) => {
  const firstProject = await createProject(request, "First Tenant");
  const secondProject = await createProject(request, "Second Tenant");
  const run = makeRun(firstProject.projectId);

  const upload = await request.post("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(firstProject.credential),
    data: run
  });

  expect(upload.status()).toBe(201);

  const history = await request.get("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(secondProject.credential)
  });

  expect(history.status()).toBe(200);
  await expect(history.json()).resolves.toMatchObject({
    projectId: secondProject.projectId,
    runs: []
  });

  const detail = await request.get(
    `/api/test-evidence-release-gate/runs/${encodeURIComponent(run.runId)}`,
    { headers: projectHeaders(secondProject.credential) }
  );

  expect(detail.status()).toBe(404);
});

test("rotates project credentials and invalidates the previous credential", async ({ request }) => {
  const project = await createProject(request);

  const rotation = await request.post(
    `/api/test-evidence-release-gate/projects/${project.projectId}/rotate`,
    {
      headers: { Authorization: `Bearer ${ADMIN_KEY}` }
    }
  );

  expect(rotation.status()).toBe(200);

  const rotated = await rotation.json();
  expect(rotated.credential).toMatch(/^rp_/);
  expect(rotated.credential).not.toBe(project.credential);

  const oldCredential = await request.get("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential)
  });

  expect(oldCredential.status()).toBe(401);

  const newCredential = await request.get("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(rotated.credential)
  });

  expect(newCredential.status()).toBe(200);
});

test("revokes project credentials", async ({ request }) => {
  const project = await createProject(request);

  const revoke = await request.delete(
    `/api/test-evidence-release-gate/projects/${project.projectId}/credential`,
    {
      headers: { Authorization: `Bearer ${ADMIN_KEY}` }
    }
  );

  expect(revoke.status()).toBe(200);
  await expect(revoke.json()).resolves.toMatchObject({
    projectId: project.projectId,
    credentialRevoked: true
  });

  const response = await request.get("/api/test-evidence-release-gate/runs", {
    headers: projectHeaders(project.credential)
  });

  expect(response.status()).toBe(401);
});

test("does not reveal whether a run exists to an unauthenticated caller", async ({ request }) => {
  const response = await request.get("/api/test-evidence-release-gate/runs/unknown-run");
  expect(response.status()).toBe(401);
});

test.describe("Test Evidence Release Gate analytics integration", () => {
  async function uploadRun(request: APIRequestContext, credential: string, run: ReturnType<typeof createTestRun>) {
    const response = await request.post("/api/test-evidence-release-gate/runs", { headers: projectHeaders(credential), data: run });
    expect(response.status()).toBe(201);
  }
  const policy = (overrides: Record<string, unknown> = {}) => ({ failOnTestFailure: true, failOnNewFailures: false, minimumPassRate: 80, requiredProjects: ["chromium"], ...overrides });
  test("returns accurate summary", async ({ request }) => {
    const project = await createProject(request); const run = makeRun(project.projectId); await uploadRun(request, project.credential, run);
    const response = await request.get(`/api/test-evidence-release-gate/runs/${run.runId}/summary`, { headers: projectHeaders(project.credential) });
    expect(response.status()).toBe(200); await expect(response.json()).resolves.toMatchObject({ runId: run.runId, summary: { total: 2, passed: 2, failed: 0, durationMs: 3400, passRate: 100 } });
  });
  test("detects new failures on the same branch", async ({ request }) => {
    const project = await createProject(request);
    const baseline = createTestRun({ projectId: project.projectId, runId: `base-${crypto.randomUUID()}`, branch: "main", completedAt: "2026-12-24T09:01:00.000Z" });
    const current = createTestRun({ projectId: project.projectId, runId: `current-${crypto.randomUUID()}`, branch: "main", startedAt: "2026-12-24T10:00:00.000Z", completedAt: "2026-12-24T10:01:00.000Z", status: "failed", results: baseline.results.map((r, i) => ({ ...r, status: i === 0 ? "failed" : "passed", ...(i === 0 ? { errorMessage: "Regression detected." } : {}) })) });
    await uploadRun(request, project.credential, baseline); await uploadRun(request, project.credential, current);
    const response = await request.get(`/api/test-evidence-release-gate/runs/${current.runId}/comparison`, { headers: projectHeaders(project.credential) });
    expect(response.status()).toBe(200); await expect(response.json()).resolves.toMatchObject({ comparable: true, baselineRunId: baseline.runId, currentRunId: current.runId, newFailures: [{ testId: "test-login", previousStatus: "passed", currentStatus: "failed" }] });
  });
  test("does not compare different branches", async ({ request }) => {
    const project = await createProject(request);
    const feature = createTestRun({ projectId: project.projectId, runId: `feature-${crypto.randomUUID()}`, branch: "feature/checkout", completedAt: "2026-12-24T09:01:00.000Z" });
    const main = createTestRun({ projectId: project.projectId, runId: `main-${crypto.randomUUID()}`, branch: "main", completedAt: "2026-12-24T10:01:00.000Z" });
    await uploadRun(request, project.credential, feature); await uploadRun(request, project.credential, main);
    const response = await request.get(`/api/test-evidence-release-gate/runs/${main.runId}/comparison`, { headers: projectHeaders(project.credential) });
    expect(response.status()).toBe(200); await expect(response.json()).resolves.toMatchObject({ comparable: false, baselineRunId: null, currentRunId: main.runId });
  });
  test("evaluates passing release policy", async ({ request }) => {
    const project = await createProject(request); const run = makeRun(project.projectId); await uploadRun(request, project.credential, run);
    const response = await request.post(`/api/test-evidence-release-gate/runs/${run.runId}/evaluate`, { headers: projectHeaders(project.credential), data: policy() });
    expect(response.status()).toBe(200); await expect(response.json()).resolves.toMatchObject({ outcome: "pass", baselineAvailable: false, reasons: [] });
  });
  test("fails release policy when tests fail", async ({ request }) => {
    const project = await createProject(request);
    const run = createTestRun({ projectId: project.projectId, runId: `failed-${crypto.randomUUID()}`, status: "failed", results: [{ testId: "test-login", title: "allows a valid login", file: "tests/login.spec.ts", project: "chromium", status: "failed", durationMs: 1000, retry: 0, errorMessage: "Login failed." }] });
    await uploadRun(request, project.credential, run);
    const response = await request.post(`/api/test-evidence-release-gate/runs/${run.runId}/evaluate`, { headers: projectHeaders(project.credential), data: policy() });
    expect(response.status()).toBe(200); await expect(response.json()).resolves.toMatchObject({ outcome: "fail", baselineAvailable: false });
  });
  test("returns inconclusive when new-failure policy has no baseline", async ({ request }) => {
    const project = await createProject(request); const run = makeRun(project.projectId); await uploadRun(request, project.credential, run);
    const response = await request.post(`/api/test-evidence-release-gate/runs/${run.runId}/evaluate`, { headers: projectHeaders(project.credential), data: policy({ failOnNewFailures: true }) });
    expect(response.status()).toBe(200); await expect(response.json()).resolves.toMatchObject({ baselineAvailable: false, outcome: "inconclusive" });
  });
  test("fails new-failure policy when regression is detected", async ({ request }) => {
    const project = await createProject(request);
    const baseline = createTestRun({ projectId: project.projectId, runId: `policy-base-${crypto.randomUUID()}`, completedAt: "2026-12-24T09:01:00.000Z" });
    const current = createTestRun({ projectId: project.projectId, runId: `policy-current-${crypto.randomUUID()}`, startedAt: "2026-12-24T10:00:00.000Z", completedAt: "2026-12-24T10:01:00.000Z", status: "failed", results: baseline.results.map((r, i) => ({ ...r, status: i === 0 ? "failed" : "passed", ...(i === 0 ? { errorMessage: "Regression detected." } : {}) })) });
    await uploadRun(request, project.credential, baseline); await uploadRun(request, project.credential, current);
    const response = await request.post(`/api/test-evidence-release-gate/runs/${current.runId}/evaluate`, { headers: projectHeaders(project.credential), data: policy({ failOnTestFailure: false, failOnNewFailures: true }) });
    expect(response.status()).toBe(200); await expect(response.json()).resolves.toMatchObject({ outcome: "fail", baselineAvailable: true, newFailureCount: 1 });
  });
  test("rejects invalid release policy", async ({ request }) => {
    const project = await createProject(request); const run = makeRun(project.projectId); await uploadRun(request, project.credential, run);
    const response = await request.post(`/api/test-evidence-release-gate/runs/${run.runId}/evaluate`, { headers: projectHeaders(project.credential), data: policy({ minimumPassRate: 101 }) });
    expect(response.status()).toBe(400);
  });
  test("applies shared defaults when release policy fields are omitted", async ({ request }) => {
    const project = await createProject(request); const run = makeRun(project.projectId); await uploadRun(request, project.credential, run);
    const response = await request.post(`/api/test-evidence-release-gate/runs/${run.runId}/evaluate`, { headers: projectHeaders(project.credential), data: {} });
    expect(response.status()).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      outcome: "pass",
      policy: {
        failOnTestFailure: true,
        failOnNewFailures: false,
        minimumPassRate: 0,
        requiredProjects: []
      }
    });
  });
  test("rejects duplicate required project names after trimming", async ({ request }) => {
    const project = await createProject(request); const run = makeRun(project.projectId); await uploadRun(request, project.credential, run);
    const response = await request.post(`/api/test-evidence-release-gate/runs/${run.runId}/evaluate`, {
      headers: projectHeaders(project.credential),
      data: { requiredProjects: ["chromium", " chromium "] }
    });
    expect(response.status()).toBe(400);
  });
  test("isolates analytics between projects", async ({ request }) => {
    const owner = await createProject(request, "Analytics Owner"); const other = await createProject(request, "Analytics Other Tenant"); const run = makeRun(owner.projectId); await uploadRun(request, owner.credential, run);
    const response = await request.get(`/api/test-evidence-release-gate/runs/${run.runId}/summary`, { headers: projectHeaders(other.credential) }); expect(response.status()).toBe(404);
  });
  test("rejects unsupported analytics methods", async ({ request }) => {
    const project = await createProject(request); const run = makeRun(project.projectId); await uploadRun(request, project.credential, run);
    const response = await request.post(`/api/test-evidence-release-gate/runs/${run.runId}/summary`, { headers: projectHeaders(project.credential) }); expect(response.status()).toBe(405);
  });
});
