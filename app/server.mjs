import { createServer } from "node:http";
import { createTestEvidenceReleaseGateService } from "./service.mjs";

const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 4173);
const maxBodySize = 1024 * 1024;

if (!new Set(["127.0.0.1", "localhost", "::1"]).has(host)) {
  throw new Error(
    "Test Evidence Release Gate API only binds to loopback addresses. Use a TLS-terminating local reverse proxy if remote access is required."
  );
}

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error("PORT must be an integer between 0 and 65535.");
}

const contentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'";

if (process.platform !== "win32" && process.env.TEST_EVIDENCE_RELEASE_GATE_DB_PATH !== ":memory:") {
  process.umask(0o077);
}

const testEvidenceReleaseGate = createTestEvidenceReleaseGateService();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, data, additionalHeaders = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": contentSecurityPolicy,
    ...additionalHeaders
  });
  response.end(JSON.stringify(data));
}

async function readJson(request, maxBytes = maxBodySize) {
  const contentType = request.headers["content-type"]
    ?.split(";")[0]
    .trim()
    .toLowerCase();

  if (contentType !== "application/json") {
    throw new HttpError(415, "Content-Type must be application/json");
  }

  const declaredLength = request.headers["content-length"];

  if (declaredLength !== undefined) {
    const length = Number(declaredLength);

    if (!Number.isSafeInteger(length) || length < 0 || length > maxBytes) {
      const error = new HttpError(413, "Request body is too large");
      error.closeConnection = true;
      throw error;
    }
  }

  const chunks = [];
  let size = 0;
  const iterator = request.iterator({ destroyOnReturn: false });

  while (true) {
    const result = await iterator.next();

    if (result.done) break;

    const chunk = result.value;
    size += chunk.length;

    if (size > maxBytes) {
      request.pause();

      const error = new HttpError(413, "Request body is too large");
      error.closeConnection = true;
      throw error;
    }

    chunks.push(chunk);
  }

  try {
    const content = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    const jsonText = content.charCodeAt(0) === 0xfeff
      ? content.slice(1)
      : content;
    return JSON.parse(jsonText);
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

const server = createServer(async (request, response) => {
  let url;

  try {
    url = new URL(
      request.url || "/",
      `http://${request.headers.host || host}`
    );
  } catch {
    sendJson(response, 400, { error: "Invalid request URL." });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/health") {
    sendJson(response, 200, { status: "ok" });
    return;
  }

  if (
    await testEvidenceReleaseGate.handle(
      request,
      response,
      url,
      sendJson,
      readJson
    )
  ) {
    return;
  }

  sendJson(response, 404, { error: "Not found" });
});

server.requestTimeout = 30_000;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;

server.listen(port, host, () => {
  console.log(`Test Evidence Release Gate local API listening at http://${host}:${port}`);
});

let shuttingDown = false;

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;

  const forceCloseTimer = setTimeout(() => {
    server.closeAllConnections();
  }, 10_000);
  forceCloseTimer.unref();

  server.close((error) => {
    clearTimeout(forceCloseTimer);

    if (error) {
      console.error(`HTTP server shutdown failed: ${error.message}`);
      process.exitCode = 1;
    }

    try {
      testEvidenceReleaseGate.close();
    } catch (closeError) {
      console.error(`Database shutdown failed: ${closeError.message}`);
      process.exitCode = 1;
    }

    if (process.connected) {
      process.disconnect();
    }
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("message", (message) => {
  if (message && typeof message === "object" && message.type === "shutdown") {
    shutdown();
  }
});
