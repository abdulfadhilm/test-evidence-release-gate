import { test, expect } from "@playwright/test";
import { request as httpRequest } from "node:http";

function httpRequestHealthCheck(port: number): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest({
      host: "127.0.0.1",
      port,
      path: "/api/health",
      method: "GET"
    }, (incoming) => {
      incoming.resume();
      incoming.on("end", () => resolve(incoming.statusCode));
    });

    outgoing.setTimeout(5000, () => {
      outgoing.destroy(new Error("Health check timed out."));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

test("serves security headers on API responses", async ({ request }) => {
  const response = await request.get("/api/health");
  const headers = response.headers();

  expect(response.status()).toBe(200);
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["permissions-policy"]).toContain("geolocation=()");
  expect(headers["cross-origin-resource-policy"]).toBe("same-origin");
  expect(headers["content-security-policy"]).toContain("default-src 'none'");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
});


test("does not serve a browser dashboard or static frontend assets", async ({ request }) => {
  for (const path of ["/", "/dashboard.css", "/dashboard.js"]) {
    const response = await request.get(path);

    expect(response.status()).toBe(404);
    expect(await response.json()).toEqual({ error: "Not found" });
  }
});
test("stops reading an oversized chunked request and closes its connection", async () => {
  const port = Number(process.env.TEST_EVIDENCE_RELEASE_GATE_TEST_PORT || 4173);

  const result = await new Promise<{
    statusCode: number | undefined;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>((resolve, reject) => {
    const outgoing = httpRequest({
      host: "127.0.0.1",
      port,
      path: "/api/test-evidence-release-gate/projects",
      method: "POST",
      headers: {
        Authorization: "Bearer test-evidence-release-gate-test-admin-key",
        "Content-Type": "application/json",
        "Transfer-Encoding": "chunked"
      }
    }, (incoming) => {
      let body = "";

      incoming.setEncoding("utf8");
      incoming.on("data", (chunk) => {
        body += chunk;
      });

      incoming.on("end", () => {
        resolve({
          statusCode: incoming.statusCode,
          headers: incoming.headers,
          body
        });
      });
    });

    outgoing.setTimeout(10000, () => {
      outgoing.destroy(new Error("Chunked request timed out."));
    });

    outgoing.on("error", reject);
    outgoing.write(Buffer.alloc(1024 * 1024 + 1, 97));
    outgoing.end();
  });

  expect(result.statusCode).toBe(413);
  expect(result.headers.connection).toBe("close");
  expect(JSON.parse(result.body)).toEqual({
    error: "Request body is too large"
  });
});
test("returns correct client errors for malformed and oversized Test Evidence Release Gate requests", async ({ request }) => {
  const projectResponse = await request.post("/api/test-evidence-release-gate/projects", {
    headers: {
      Authorization: "Bearer test-evidence-release-gate-test-admin-key"
    },
    data: {
      name: "Request Error Regression Project"
    }
  });

  expect(projectResponse.status()).toBe(201);

  const project = await projectResponse.json() as {
    projectId: string;
    credential: string;
  };

  const authorization = `Bearer ${project.credential}`;

  const malformed = await request.post("/api/test-evidence-release-gate/runs", {
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json"
    },
    data: Buffer.from("{")
  });

  expect(malformed.status()).toBe(400);
  expect(await malformed.json()).toEqual({
    error: "Invalid JSON"
  });

  const oversized = await new Promise<{
    statusCode: number | undefined;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>((resolve, reject) => {
    const outgoing = httpRequest({
      host: "127.0.0.1",
      port: Number(process.env.TEST_EVIDENCE_RELEASE_GATE_TEST_PORT || 4173),
      path: "/api/test-evidence-release-gate/runs",
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
        "Content-Length": String(64 * 1024 * 1024 + 1)
      }
    }, (incoming) => {
      let body = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk) => {
        body += chunk;
      });
      incoming.on("end", () => {
        resolve({
          statusCode: incoming.statusCode,
          headers: incoming.headers,
          body
        });
      });
    });

    outgoing.setTimeout(5000, () => {
      outgoing.destroy(new Error("Oversized request was not rejected promptly."));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });

  expect(oversized.statusCode).toBe(413);
  expect(oversized.headers.connection).toBe("close");
  expect(JSON.parse(oversized.body)).toEqual({
    error: "Request body is too large"
  });
});

test("rejects invalid UTF-8 request bodies instead of replacing malformed bytes", async ({ request }) => {
  const malformedUtf8 = Buffer.from([
    0x7b, 0x22, 0x6e, 0x61, 0x6d, 0x65, 0x22, 0x3a, 0x22,
    0xc3, 0x28,
    0x22, 0x7d
  ]);

  const response = await request.post("/api/test-evidence-release-gate/projects", {
    headers: {
      Authorization: "Bearer test-evidence-release-gate-test-admin-key",
      "Content-Type": "application/json"
    },
    data: malformedUtf8
  });

  expect(response.status()).toBe(400);
  expect(await response.json()).toEqual({ error: "Invalid JSON" });
});

test("accepts UTF-8 BOM JSON requests from Windows tooling", async ({ request }) => {
  const response = await request.post("/api/test-evidence-release-gate/projects", {
    headers: {
      Authorization: "Bearer test-evidence-release-gate-test-admin-key",
      "Content-Type": "application/json"
    },
    data: Buffer.from(`\uFEFF${JSON.stringify({ name: "BOM Request Project" })}`, "utf8")
  });

  expect(response.status()).toBe(201);
  await expect(response.json()).resolves.toMatchObject({
    name: "BOM Request Project"
  });
});



test("returns a client error for malformed Host headers without terminating the server", async () => {
  const port = Number(process.env.TEST_EVIDENCE_RELEASE_GATE_TEST_PORT || 4173);

  const result = await new Promise<{
    statusCode: number | undefined;
    body: string;
  }>((resolve, reject) => {
    const outgoing = httpRequest({
      host: "127.0.0.1",
      port,
      path: "/api/health",
      method: "GET",
      headers: {
        Host: "[invalid"
      }
    }, (incoming) => {
      let body = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk) => {
        body += chunk;
      });
      incoming.on("end", () => {
        resolve({ statusCode: incoming.statusCode, body });
      });
    });

    outgoing.setTimeout(5000, () => {
      outgoing.destroy(new Error("Malformed Host request timed out."));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });

  expect(result.statusCode).toBe(400);
  expect(JSON.parse(result.body)).toEqual({
    error: "Invalid request URL."
  });

  const health = await httpRequestHealthCheck(port);
  expect(health).toBe(200);
});
