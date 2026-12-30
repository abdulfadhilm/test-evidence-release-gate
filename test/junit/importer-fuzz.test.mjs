import test from "node:test";
import assert from "node:assert/strict";
import { importJUnitXml } from "../../packages/junit/importer.mjs";

const metadata = {
  projectId: "fuzz-project",
  project: "fuzz-suite",
  branch: "main",
  commitSha: "a".repeat(40),
  runId: "deterministic-fuzz",
  startedAt: "2026-12-26T00:00:00.000Z",
  completedAt: "2026-12-26T00:00:01.000Z"
};

test("rejects a deterministic 5,000-case malformed JUnit corpus", () => {
  let seed = 0x5eed1234;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const token = () => Math.floor(random() * 0x7fffffff).toString(36);
  const malformed = [
    (value) => `<testsuite><testcase name="bad\u0001${value}"/></testsuite>`,
    (value) => `<testsuite><testcase name="bad&#xD800;${value}"/></testsuite>`,
    (value) => `<testsuite><testcase name="bad&unknown${value};"/></testsuite>`,
    (value) => `<!--${value}---><testsuite><testcase name="case"/></testsuite>`,
    (value) => `<testsuite><testcase name="case"x${value}="value"/></testsuite>`,
    (value) => `<testsuite><testcase name="a" name="${value}"/></testsuite>`,
    (value) => `<testsuite><testcase name="${value}"></testsuites>`,
    (value) => `<testsuite><testcase name="${value}"/></testsuite><testsuite/>`,
    (value) => `<!--before ${value}--><?xml version="1.0"?><testsuite><testcase name="case"/></testsuite>`,
    (value) => `<!DOCTYPE testsuite [${value}]><testsuite><testcase name="case"/></testsuite>`,
    (value) => `${value}<testsuite><testcase name="case"/></testsuite>`,
    (value) => `\u00a0<testsuite><testcase name="${value}"/></testsuite>`
  ];

  for (let index = 0; index < 5000; index += 1) {
    const xml = malformed[index % malformed.length](token());
    assert.throws(
      () => importJUnitXml(xml, metadata),
      (error) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /^JUnit import failed:/);
        return true;
      },
      `Malformed XML case ${index} should be rejected`
    );
  }
});
