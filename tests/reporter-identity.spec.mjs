import assert from "node:assert/strict";
import test from "node:test";

import { createStableTestId } from "../packages/playwright-reporter/identity.mjs";

test("keeps identity stable when source line positions change", () => {
  const before = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  const after = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  assert.equal(before, after);
});

test("normalizes Windows and POSIX path separators", () => {
  const windowsPath = createStableTestId(
    "chromium",
    "tests\\api\\api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  const posixPath = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  assert.equal(windowsPath, posixPath);
});

test("normalizes redundant relative path segments", () => {
  const normalized = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  const redundant = createStableTestId(
    "chromium",
    "./tests/api/../api/api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  assert.equal(normalized, redundant);
});

test("changes identity when the test title changes", () => {
  const original = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  const renamed = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["", "users.spec.ts", "creates a user with valid data"]
  );

  assert.notEqual(original, renamed);
});

test("changes identity when the project changes", () => {
  const chromium = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  const firefox = createStableTestId(
    "firefox",
    "tests/api/api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  assert.notEqual(chromium, firefox);
});

test("changes identity when the test file changes", () => {
  const original = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  const moved = createStableTestId(
    "chromium",
    "tests/api/users.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  assert.notEqual(original, moved);
});

test("avoids ambiguous identities when values contain separators", () => {
  const first = createStableTestId(
    "project|one",
    "tests/users.spec.ts",
    ["", "creates user"]
  );

  const second = createStableTestId(
    "project",
    "one|tests/users.spec.ts",
    ["", "creates user"]
  );

  assert.notEqual(first, second);
});

test("returns a deterministic SHA-256 hexadecimal identifier", () => {
  const id = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["", "users.spec.ts", "creates a user"]
  );

  assert.match(id, /^[a-f0-9]{64}$/);
});

test("creates distinct stable IDs for duplicate test definitions", () => {
  const first = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["users.spec.ts", "creates a user"],
    0
  );
  const second = createStableTestId(
    "chromium",
    "tests/api/api.spec.ts",
    ["users.spec.ts", "creates a user"],
    1
  );

  assert.notEqual(first, second);
});

test("rejects invalid duplicate identity occurrence values", () => {
  assert.throws(
    () => createStableTestId(
      "chromium",
      "tests/api/api.spec.ts",
      ["users.spec.ts", "creates a user"],
      -1
    ),
    /non-negative integer/
  );
});
