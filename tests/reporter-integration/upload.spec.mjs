import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { uploadTestRun } from "../../packages/playwright-reporter/upload.mjs";

const token = `rp_${"a".repeat(43)}`;

const run = {
  schemaVersion: "2.0",
  status: "passed",
  runId: "upload-integration-run",
  projectId: "upload-integration-project",
  commitSha: "a".repeat(40),
  branch: "main",
  startedAt: "2026-12-24T09:00:00.000Z",
  completedAt: "2026-12-24T09:01:00.000Z",
  results: []
};

let server;
let baseUrl;
let receivedAuthorization;
let receivedPayload;
let responseStatus = 201;
let responseBody;

before(async () => {
  server = createServer(async (request, response) => {
    const chunks = [];

    for await (const chunk of request) chunks.push(chunk);

    receivedAuthorization = request.headers.authorization;

    try {
      receivedPayload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      receivedPayload = null;
    }

    response.writeHead(responseStatus, {
      "Content-Type": "application/json"
    });

    response.end(JSON.stringify(
      responseBody ?? {
        accepted: true,
        projectId: run.projectId,
        runId: run.runId,
        resultCount: run.results.length,
        createdAt: new Date().toISOString()
      }
    ));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    );
  }
});

describe("Test Evidence Release Gate HTTP upload", () => {
  it("uploads a run with bearer authentication", async () => {
    responseStatus = 201;
    responseBody = undefined;

    const result = await uploadTestRun(run, {
      apiUrl: baseUrl,
      token
    });

    assert.equal(receivedAuthorization, `Bearer ${token}`);
    assert.deepEqual(receivedPayload, run);
    assert.equal(result.accepted, true);
    assert.equal(result.runId, run.runId);
  });

  it("rejects an invalid project credential before sending", async () => {
    await assert.rejects(
      uploadTestRun(run, {
        apiUrl: baseUrl,
        token: "invalid"
      }),
      /credential is missing or invalid/
    );
  });

  it("rejects non-HTTPS remote API origins", async () => {
    await assert.rejects(
      uploadTestRun(run, {
        apiUrl: "http://example.com",
        token
      }),
      /must use HTTPS/
    );
  });

  it("rejects API origins containing a path", async () => {
    await assert.rejects(
      uploadTestRun(run, {
        apiUrl: `${baseUrl}/unexpected`,
        token
      }),
      /must be an origin/
    );
  });

  it("reports API authorization failures", async () => {
    responseStatus = 401;
    responseBody = { error: "A valid project credential is required." };

    await assert.rejects(
      uploadTestRun(run, {
        apiUrl: baseUrl,
        token
      }),
      /HTTP 401/
    );

    responseStatus = 201;
    responseBody = undefined;
  });

  it("rejects unexpected successful API responses", async () => {
    responseBody = {
      accepted: true,
      projectId: "different-project",
      runId: run.runId,
      resultCount: 0,
      createdAt: new Date().toISOString()
    };

    await assert.rejects(
      uploadTestRun(run, {
        apiUrl: baseUrl,
        token
      }),
      /unexpected ingestion response/
    );

    responseBody = undefined;
  });
});

async function withTemporaryServer(handler, callback) {
  const temporaryServer = createServer(handler);

  await new Promise((resolve, reject) => {
    temporaryServer.once("error", reject);
    temporaryServer.listen(0, "127.0.0.1", resolve);
  });

  const address = temporaryServer.address();
  const apiUrl = "http://127.0.0.1:" + address.port;

  try {
    await callback(apiUrl);
  } finally {
    temporaryServer.closeAllConnections();

    await new Promise((resolve, reject) => {
      temporaryServer.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }
}

describe("Test Evidence Release Gate HTTP upload failure handling", () => {
  it("reports upload timeouts", async () => {
    await withTemporaryServer(
      () => {},
      async (apiUrl) => {
        await assert.rejects(
          uploadTestRun(run, {
            apiUrl,
            token,
            timeoutMs: 1000
          }),
          /Test Evidence Release Gate upload timed out/
        );
      }
    );
  });

  it("reports connection failures", async () => {
    const reservation = createServer();

    await new Promise((resolve, reject) => {
      reservation.once("error", reject);
      reservation.listen(0, "127.0.0.1", resolve);
    });

    const address = reservation.address();

    await new Promise((resolve, reject) => {
      reservation.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });

    await assert.rejects(
      uploadTestRun(run, {
        apiUrl: "http://127.0.0.1:" + address.port,
        token
      }),
      /Test Evidence Release Gate upload could not reach the API/
    );
  });

  it("rejects malformed JSON in a successful API response", async () => {
    await withTemporaryServer(
      (_request, response) => {
        response.writeHead(201, {
          "Content-Type": "application/json"
        });
        response.end("{invalid-json");
      },
      async (apiUrl) => {
        await assert.rejects(
          uploadTestRun(run, {
            apiUrl,
            token
          }),
          /Test Evidence Release Gate API returned an invalid success response/
        );
      }
    );
  });

  it("rejects API redirects instead of following them", async () => {
    await withTemporaryServer(
      (_request, response) => {
        response.writeHead(302, {
          Location: "/redirect-target"
        });
        response.end();
      },
      async (apiUrl) => {
        await assert.rejects(
          uploadTestRun(run, {
            apiUrl,
            token
          }),
          /Test Evidence Release Gate upload could not reach the API/
        );
      }
    );
  });
});