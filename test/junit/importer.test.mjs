import test from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { importJUnitXml } from "../../packages/junit/importer.mjs";

const metadata = {
  projectId: "project-123",
  project: "api-tests",
  branch: "main",
  commitSha: "abc123",
  runId: "run-001",
  startedAt: "2026-12-25T10:00:00.000Z",
  completedAt: "2026-12-25T10:01:00.000Z"
};

test("imports passing, failing and skipped JUnit test cases", () => {
  const xml = `
    <testsuites>
      <testsuite name="API" tests="3">
        <testcase classname="Users" name="creates user" time="0.25"/>
        <testcase classname="Users" name="rejects invalid user" time="0.5">
          <failure message="Expected 400">Expected 400</failure>
        </testcase>
        <testcase classname="Users" name="deletes user" time="0">
          <skipped/>
        </testcase>
      </testsuite>
    </testsuites>
  `;

  const run = importJUnitXml(xml, metadata);

  assert.equal(run.schemaVersion, "2.1");
  assert.equal(run.status, "failed");
  assert.equal(run.results.length, 3);
  assert.deepEqual(
    run.results.map((result) => result.status),
    ["passed", "failed", "skipped"]
  );
  assert.equal(run.results[0].durationMs, 250);
  assert.equal(run.results[1].errorMessage.includes("Expected 400"), true);
});

test("imports a single testsuite root", () => {
  const run = importJUnitXml(
    `<testsuite name="unit"><testcase classname="Math" name="adds" time="1.2"/></testsuite>`,
    metadata
  );

  assert.equal(run.status, "passed");
  assert.equal(run.results.length, 1);
  assert.equal(run.results[0].durationMs, 1200);
});

test("imports nested test suites", () => {
  const run = importJUnitXml(
    `<testsuites><testsuite name="root"><testsuite name="nested"><testcase name="nested test"/></testsuite></testsuite></testsuites>`,
    metadata
  );

  assert.equal(run.results.length, 1);
  assert.equal(run.results[0].title, "nested test");
});

test("generates deterministic unique test identities", () => {
  const xml = `<testsuite name="unit"><testcase classname="A" name="same"/><testcase classname="A" name="same"/></testsuite>`;

  const first = importJUnitXml(xml, metadata);
  const second = importJUnitXml(xml, metadata);

  assert.equal(first.results[0].testId, second.results[0].testId);
  assert.equal(first.results[1].testId, second.results[1].testId);
  assert.notEqual(first.results[0].testId, first.results[1].testId);
});

test("rejects malformed XML", () => {
  assert.throws(
    () => importJUnitXml("<testsuite><testcase></testsuite>", metadata),
    /Malformed XML/
  );
});

test("rejects empty reports", () => {
  assert.throws(
    () => importJUnitXml("<testsuites></testsuites>", metadata),
    /No test cases/
  );
});

test("rejects self-closing empty reports", () => {
  assert.throws(
    () => importJUnitXml("<testsuites/>", metadata),
    /No test cases/
  );
});
test("rejects XML entity declarations", () => {
  const xml = `<!DOCTYPE testsuite [<!ENTITY x "unsafe">]><testsuite><testcase name="&x;"/></testsuite>`;

  assert.throws(
    () => importJUnitXml(xml, metadata),
    /DOCTYPE and entity declarations/
  );
});

test("rejects missing run metadata", () => {
  assert.throws(
    () => importJUnitXml("<testsuite><testcase name='test'/></testsuite>", {}),
    /projectId/
  );
});

test("rejects invalid timestamps through schema validation", () => {
  assert.throws(
    () => importJUnitXml(
      "<testsuite><testcase name='test'/></testsuite>",
      { ...metadata, startedAt: "not-a-date" }
    ),
    /startedAt/
  );
});

test("rejects invalid durations", () => {
  assert.throws(
    () => importJUnitXml(
      `<testsuite><testcase name="test" time="-2"/></testsuite>`,
      metadata
    ),
    /Invalid duration/
  );
});
test("rejects XML larger than the configured byte limit", () => {
  const oversizedXml = `<testsuite>${" ".repeat(10 * 1024 * 1024)}</testsuite>`;

  assert.throws(
    () => importJUnitXml(oversizedXml, metadata),
    /exceeds the 10485760 byte limit/
  );
});

test("rejects reports exceeding the maximum test count", () => {
  const cases = Array.from(
    { length: 10001 },
    (_, index) => `<testcase name="test-${index}"/>`
  ).join("");

  const xml = `<testsuite>${cases}</testsuite>`;

  assert.throws(
    () => importJUnitXml(xml, metadata),
    /cannot contain more than 10000 test cases/
  );
});

test("limits imported failure details to 4096 characters", () => {
  const longFailure = "x".repeat(5000);
  const xml = `<testsuite><testcase name="long failure"><failure>${longFailure}</failure></testcase></testsuite>`;

  const run = importJUnitXml(xml, metadata);

  assert.equal(run.results[0].status, "failed");
  assert.equal(run.results[0].errorMessage.length, 4096);
});
test("rejects excessively nested test suites", () => {
  let xml = `<testcase name="deep test"/>`;

  for (let index = 0; index < 110; index += 1) {
    xml = `<testsuite name="nested">${xml}</testsuite>`;
  }

  assert.throws(
    () => importJUnitXml(xml, metadata),
    /Maximum nested tags exceeded/
  );
});

test("preserves validated provenance metadata", () => {
  const provenance = { provider: "github-actions", repository: "example/api", trigger: "push" };
  const run = importJUnitXml(
    `<testsuite name="unit"><testcase classname="Math" name="adds" time="0.1"/></testsuite>`,
    { ...metadata, provenance }
  );
  assert.deepEqual(run.provenance, provenance);
  assert.equal(run.schemaVersion, "2.1");
});

test("supports XML declarations, comments, CDATA and predefined character references", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <!-- generated by a test runner -->
    <testsuite name="unit">
      <testcase classname="A &amp; B" name="handles &quot;quoted&quot; input">
        <failure message="assertion &lt; expected"><![CDATA[actual < expected]]></failure>
      </testcase>
    </testsuite>`;
  const run = importJUnitXml(xml, metadata);
  assert.equal(run.results[0].title, 'handles "quoted" input');
  assert.match(run.results[0].file, /A & B/);
  assert.match(run.results[0].errorMessage, /actual < expected/);
});

test("rejects unterminated and unknown XML entities", () => {
  for (const value of ["a & b", "&unknown;"]) {
    assert.throws(
      () => importJUnitXml(`<testsuite><testcase name="${value}"/></testsuite>`, metadata),
      /entity/
    );
  }
});

test("rejects duplicate attributes and multiple root elements", () => {
  assert.throws(
    () => importJUnitXml('<testsuite><testcase name="a" name="b"/></testsuite>', metadata),
    /Duplicate attribute/
  );
  assert.throws(
    () => importJUnitXml('<testsuite/><testsuite/>', metadata),
    /Multiple root elements/
  );
});

test("accepts a UTF-8 BOM and rejects invalid XML control characters", () => {
  const run = importJUnitXml('\uFEFF<testsuite><testcase name="bom"/></testsuite>', metadata);
  assert.equal(run.results.length, 1);
  assert.throws(
    () => importJUnitXml('<testsuite><testcase name="bad\u0001value"/></testsuite>', metadata),
    /Invalid character/
  );
});

test("rejects XML documents with excessive element counts", () => {
  const xml = `<testsuite>${"<ignored/>".repeat(100000)}</testsuite>`;
  assert.throws(
    () => importJUnitXml(xml, metadata),
    /Maximum XML element count/
  );
});


test("accepts greater-than characters in XML attribute values", () => {
  const run = importJUnitXml(
    '<testsuite name="unit"><testcase name="value is > threshold"/></testsuite>',
    metadata
  );
  assert.equal(run.results[0].title, "value is > threshold");
});

test("rejects attributes without required separating whitespace", () => {
  assert.throws(
    () => importJUnitXml(
      '<testsuite><testcase name="case"x="1"/></testsuite>',
      metadata
    ),
    /Whitespace is required before an attribute/
  );
});

test("rejects invalid XML 1.0 characters in text and character references", () => {
  for (const xml of [
    '<testsuite><testcase name="bad\uFFFE"/></testsuite>',
    '<testsuite><testcase name="bad&#xFFFF;"/></testsuite>',
    '<testsuite><testcase name="bad&#0;"/></testsuite>'
  ]) {
    assert.throws(() => importJUnitXml(xml, metadata), /XML.*character/);
  }
});

test("rejects misplaced and duplicate XML declarations", () => {
  for (const xml of [
    ' <!-- comment --><?xml version="1.0"?><testsuite><testcase name="case"/></testsuite>',
    '<?xml version="1.0"?><?xml version="1.0"?><testsuite><testcase name="case"/></testsuite>',
    '<?xml invalid?><testsuite><testcase name="case"/></testsuite>'
  ]) {
    assert.throws(() => importJUnitXml(xml, metadata), /XML declaration/);
  }
});

test("rejects malformed XML comments ending with a hyphen", () => {
  assert.throws(
    () => importJUnitXml(
      '<testsuite><!-- invalid comment ---><testcase name="case"/></testsuite>',
      metadata
    ),
    /Invalid comment/
  );
});

test("rejects lone UTF-16 surrogates in XML text", () => {
  const xml = `<testsuite><testcase name="bad${String.fromCharCode(0xd800)}"/></testsuite>`;
  assert.throws(() => importJUnitXml(xml, metadata), /XML 1.0 character/);
});


test("rejects non-XML whitespace outside the document element", () => {
  for (const xml of [
    '\u00A0<testsuite><testcase name="case"/></testsuite>',
    '\uFEFF\uFEFF<testsuite><testcase name="case"/></testsuite>'
  ]) {
    assert.throws(() => importJUnitXml(xml, metadata), /Text is not allowed outside/);
  }
});

test("normalizes XML line endings and literal attribute whitespace", () => {
  const xml = '<testsuite><testcase name="line\r\nbreak" classname="suite\rname"><failure><![CDATA[first\r\nsecond]]></failure></testcase></testsuite>';
  const run = importJUnitXml(xml, metadata);
  assert.equal(run.results[0].title, "line break");
  assert.equal(run.results[0].file, "suite name");
  assert.match(run.results[0].errorMessage, /first\nsecond/);
});


test("imports a sanitized real pytest 9 JUnit report fixture", async () => {
  const xml = await readFile(
    new URL("../fixtures/junit/pytest-9.xml", import.meta.url),
    "utf8"
  );
  const run = importJUnitXml(xml, metadata);

  assert.equal(run.results.length, 3);
  assert.deepEqual(
    run.results.map((result) => result.status),
    ["passed", "failed", "skipped"]
  );
  assert.equal(run.results[0].file, "test_sample");
  assert.match(run.results[1].errorMessage, /assert \(2 \+ 2\) == 5/);
  assert.match(run.results[2].errorMessage ?? "", /^$/);
});
