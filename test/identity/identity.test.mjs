import test from "node:test";
import assert from "node:assert/strict";
import {
  createStableTestId,
  normalizeProjectName
} from "../../packages/playwright-reporter/identity.mjs";

test("normalizes a valid project name", () => {
  assert.equal(normalizeProjectName("  chromium  "), "chromium");
});

test("uses default for an empty or invalid project name", () => {
  assert.equal(normalizeProjectName("  "), "default");
  assert.equal(normalizeProjectName(null), "default");
});

test("creates a deterministic SHA-256 test ID", () => {
  const first = createStableTestId(
    "chromium",
    "tests/example.spec.ts",
    ["Example suite", "loads the page"]
  );
  const second = createStableTestId(
    "chromium",
    "tests/example.spec.ts",
    ["Example suite", "loads the page"]
  );

  assert.equal(first, second);
  assert.match(first, /^[a-f0-9]{64}$/);
});

test("normalizes Windows separators and equivalent relative paths", () => {
  const windowsPath = createStableTestId(
    "chromium",
    "tests\\example.spec.ts",
    ["Example suite", "loads the page"]
  );
  const normalizedPath = createStableTestId(
    "chromium",
    "./tests/example.spec.ts",
    ["Example suite", "loads the page"]
  );

  assert.equal(windowsPath, normalizedPath);
});

test("creates different IDs for different projects", () => {
  const chromiumId = createStableTestId(
    "chromium",
    "tests/example.spec.ts",
    ["Example suite", "loads the page"]
  );
  const firefoxId = createStableTestId(
    "firefox",
    "tests/example.spec.ts",
    ["Example suite", "loads the page"]
  );

  assert.notEqual(chromiumId, firefoxId);
});

test("creates different IDs for different files or title paths", () => {
  const original = createStableTestId(
    "chromium",
    "tests/example.spec.ts",
    ["Example suite", "loads the page"]
  );
  const differentFile = createStableTestId(
    "chromium",
    "tests/other.spec.ts",
    ["Example suite", "loads the page"]
  );
  const differentTitle = createStableTestId(
    "chromium",
    "tests/example.spec.ts",
    ["Example suite", "shows an error"]
  );

  assert.notEqual(original, differentFile);
  assert.notEqual(original, differentTitle);
});
