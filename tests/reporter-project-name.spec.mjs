import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeProjectName } from "../packages/playwright-reporter/identity.mjs";

describe("Playwright project name normalization", () => {
  it("preserves a configured project name", () => {
    assert.equal(normalizeProjectName("chromium"), "chromium");
  });

  it("uses default for an empty Playwright project name", () => {
    assert.equal(normalizeProjectName(""), "default");
  });

  it("uses default for whitespace-only project names", () => {
    assert.equal(normalizeProjectName("   "), "default");
  });

  it("uses default when the project name is missing", () => {
    assert.equal(normalizeProjectName(undefined), "default");
    assert.equal(normalizeProjectName(null), "default");
  });

  it("trims surrounding whitespace from configured names", () => {
    assert.equal(normalizeProjectName("  firefox  "), "firefox");
  });
});