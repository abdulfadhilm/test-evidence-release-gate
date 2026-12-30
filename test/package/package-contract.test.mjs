import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, mkdir, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("root package exposes a runnable Playwright reporter subpath", async () => {
  const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.private, undefined);
  assert.equal(pkg.exports["./playwright-reporter"].import, "./packages/playwright-reporter/index.mjs");
  assert.equal(pkg.exports["./playwright-reporter"].types, "./packages/playwright-reporter/index.d.mts");
  assert.equal(pkg.peerDependencies["@playwright/test"], ">=1.50.0");
  assert.equal(pkg.peerDependenciesMeta["@playwright/test"].optional, true);

  const directory = await mkdtemp(path.join(os.tmpdir(), "test-evidence-release-gate-package-"));
  try {
    const modules = path.join(directory, "node_modules");
    await mkdir(modules, { recursive: true });
    await symlink(root, path.join(modules, "test-evidence-release-gate"), process.platform === "win32" ? "junction" : "dir");
    const result = spawnSync(process.execPath, [
      "--input-type=module",
      "-e",
      "import Reporter from 'test-evidence-release-gate/playwright-reporter'; if (typeof Reporter !== 'function') process.exit(2); console.log('PACKAGE_EXPORT_OK');"
    ], { cwd: directory, encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PACKAGE_EXPORT_OK/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("published CLI entry point is executable on POSIX systems", async () => {
  const cliPath = path.join(root, "app", "cli.mjs");
  const source = await readFile(cliPath, "utf8");
  assert.ok(source.startsWith("#!/usr/bin/env node\n"));

  if (process.platform !== "win32") {
    const details = await stat(cliPath);
    assert.notEqual(details.mode & 0o111, 0, "CLI entry point must have an executable bit");
  }
});

test("CLI runs when invoked through the npm bin symlink", async (context) => {
  if (process.platform === "win32") {
    context.skip("POSIX symlink invocation is not representative of Windows npm shims");
    return;
  }

  const directory = await mkdtemp(path.join(os.tmpdir(), "test-evidence-release-gate-bin-"));
  try {
    const binPath = path.join(directory, "test-evidence-release-gate");
    await symlink(path.join(root, "app", "cli.mjs"), binPath);
    const result = spawnSync(binPath, ["--version"], {
      encoding: "utf8",
      timeout: 10000
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Test Evidence Release Gate \d+\.\d+\.\d+\s*$/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
