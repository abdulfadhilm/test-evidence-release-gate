function validateConfiguration(apiUrl, token) {
  if (typeof apiUrl !== "string" || apiUrl.trim().length === 0) {
    throw new Error("Test Evidence Release Gate API URL is required.");
  }

  if (
    typeof token !== "string" ||
    !/^rp_[A-Za-z0-9_-]{40,64}$/.test(token)
  ) {
    throw new Error("Test Evidence Release Gate project credential is missing or invalid.");
  }

  let baseUrl;

  try {
    baseUrl = new URL(apiUrl);
  } catch {
    throw new Error("Test Evidence Release Gate API URL is invalid.");
  }

  const isLoopback =
    baseUrl.hostname === "localhost" ||
    baseUrl.hostname === "127.0.0.1" ||
    baseUrl.hostname === "[::1]";

  if (baseUrl.protocol !== "https:" && !(baseUrl.protocol === "http:" && isLoopback)) {
    throw new Error("Test Evidence Release Gate API must use HTTPS, except for loopback development.");
  }

  if (
    baseUrl.username ||
    baseUrl.password ||
    baseUrl.pathname !== "/" ||
    baseUrl.search ||
    baseUrl.hash
  ) {
    throw new Error("Test Evidence Release Gate API URL must be an origin without credentials, path, query or fragment.");
  }

  return new URL("/api/test-evidence-release-gate/runs", baseUrl);
}

export async function uploadTestRun(
  run,
  { apiUrl, token, timeoutMs = 15000 }
) {
  const endpoint = validateConfiguration(apiUrl, token);

  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
    throw new Error("Test Evidence Release Gate upload timeout must be between 1000 and 120000 milliseconds.");
  }

  let response;

  try {
    response = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify(run)
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new Error("Test Evidence Release Gate upload timed out.");
    }

    throw new Error(
      `Test Evidence Release Gate upload could not reach the API: ${
        error instanceof Error ? error.message : "Network error"
      }`
    );
  }

  if (!response.ok) {
    let message = `HTTP ${response.status}`;

    try {
      const body = await response.json();

      if (typeof body.error === "string" && body.error.length > 0) {
        message += `: ${body.error.slice(0, 300)}`;
      }
    } catch {
    }

    throw new Error(`Test Evidence Release Gate upload failed (${message}).`);
  }

  let result;

  try {
    result = await response.json();
  } catch {
    throw new Error("Test Evidence Release Gate API returned an invalid success response.");
  }

  if (
    result?.accepted !== true ||
    result?.runId !== run.runId ||
    result?.projectId !== run.projectId
  ) {
    throw new Error("Test Evidence Release Gate API returned an unexpected ingestion response.");
  }

  return result;
}