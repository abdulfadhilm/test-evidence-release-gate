import { createHash } from "node:crypto";
import { validateTestRun } from "../schema/validate.mjs";
import { RESULT_SCHEMA_VERSION } from "../schema/constants.mjs";

export const MAX_XML_BYTES = 10 * 1024 * 1024;
const MAX_RESULTS = 10000;
const MAX_ERROR_LENGTH = 4096;

const MAX_XML_DEPTH = 100;
const MAX_XML_NODES = 100000;
const XML_ENTITIES = Object.freeze({
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"'
});

function isValidXmlCodePoint(codePoint) {
  return codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0d ||
    (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
    (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
    (codePoint >= 0x10000 && codePoint <= 0x10ffff);
}

function assertXmlCharacters(value, location) {
  for (const character of value) {
    if (!isValidXmlCodePoint(character.codePointAt(0))) {
      throw new Error(`Malformed XML: invalid XML 1.0 character at ${location}.`);
    }
  }
}

function decodeXml(value, location) {
  if (/&(?!amp;|apos;|gt;|lt;|quot;|#\d+;|#x[0-9a-f]+;)/i.test(value)) {
    throw new Error(`Malformed XML: invalid or unterminated entity at ${location}.`);
  }

  const decoded = value.replace(/&([^;]+);/g, (match, entity) => {
    if (Object.hasOwn(XML_ENTITIES, entity)) return XML_ENTITIES[entity];

    let codePoint;
    if (/^#x[0-9a-f]+$/i.test(entity)) {
      codePoint = Number.parseInt(entity.slice(2), 16);
    } else if (/^#[0-9]+$/.test(entity)) {
      codePoint = Number.parseInt(entity.slice(1), 10);
    } else {
      throw new Error(`Unsupported XML entity at ${location}.`);
    }

    if (!Number.isInteger(codePoint) || !isValidXmlCodePoint(codePoint)) {
      throw new Error(`Invalid XML character reference at ${location}.`);
    }

    return String.fromCodePoint(codePoint);
  });

  assertXmlCharacters(decoded, location);
  return decoded;
}

function parseXml(xml) {
  let index = 0;
  let root = null;
  let nodeCount = 0;
  let declarationSeen = false;
  const stack = [];

  const malformed = (message) => {
    throw new Error(`Malformed XML: ${message} (offset ${index}).`);
  };
  const skipWhitespace = () => {
    while (/[\t\n\r ]/.test(xml[index] ?? "")) index += 1;
  };
  const readName = () => {
    const match = /^[A-Za-z_:][A-Za-z0-9_.:-]*/.exec(xml.slice(index));
    if (!match) malformed("Expected an XML name");
    index += match[0].length;
    return match[0];
  };

  while (index < xml.length) {
    if (xml.startsWith("<!--", index)) {
      const end = xml.indexOf("-->", index + 4);
      if (end < 0) malformed("Unclosed comment");
      const comment = xml.slice(index + 4, end);
      if (comment.includes("--") || comment.endsWith("-")) malformed("Invalid comment");
      assertXmlCharacters(comment, "comment");
      index = end + 3;
      continue;
    }

    if (xml.startsWith("<![CDATA[", index)) {
      if (stack.length === 0) malformed("CDATA is not allowed outside the root element");
      const end = xml.indexOf("]]>", index + 9);
      if (end < 0) malformed("Unclosed CDATA section");
      const cdata = xml.slice(index + 9, end);
      assertXmlCharacters(cdata, "CDATA section");
      stack.at(-1).text += cdata.replace(/\r\n?/g, "\n");
      index = end + 3;
      continue;
    }

    if (xml.startsWith("<?", index)) {
      const end = xml.indexOf("?>", index + 2);
      if (end < 0) malformed("Unclosed processing instruction");
      const instruction = xml.slice(index + 2, end).trim();
      const declarationPattern = /^xml\s+version=(['"])1\.0\1(?:\s+encoding=(['"])[A-Za-z][A-Za-z0-9._-]*\2)?(?:\s+standalone=(['"])(?:yes|no)\3)?\s*$/;
      if (index !== 0 || declarationSeen || !declarationPattern.test(instruction) ||
        root !== null || stack.length > 0) {
        malformed("Unsupported or misplaced XML declaration");
      }
      declarationSeen = true;
      index = end + 2;
      continue;
    }

    if (xml.startsWith("<!", index)) malformed("Unsupported declaration");

    if (xml.startsWith("</", index)) {
      index += 2;
      const name = readName();
      skipWhitespace();
      if (xml[index] !== ">") malformed("Expected closing angle bracket");
      index += 1;
      const current = stack.pop();
      if (!current || current.name !== name) malformed(`Unexpected closing tag ${name}`);
      continue;
    }

    if (xml[index] === "<") {
      index += 1;
      const name = readName();
      const attributes = Object.create(null);
      let selfClosing = false;

      while (index < xml.length) {
        const beforeWhitespace = index;
        skipWhitespace();
        const hasSeparator = index > beforeWhitespace;
        if (xml.startsWith("/>", index)) {
          selfClosing = true;
          index += 2;
          break;
        }
        if (xml[index] === ">") {
          index += 1;
          break;
        }
        if (!hasSeparator) malformed("Whitespace is required before an attribute");
        const attribute = readName();
        if (Object.hasOwn(attributes, attribute)) malformed(`Duplicate attribute ${attribute}`);
        skipWhitespace();
        if (xml[index] !== "=") malformed(`Expected '=' after ${attribute}`);
        index += 1;
        skipWhitespace();
        const quote = xml[index];
        if (quote !== "'" && quote !== '"') malformed(`Expected quoted value for ${attribute}`);
        index += 1;
        const end = xml.indexOf(quote, index);
        if (end < 0) malformed(`Unclosed attribute ${attribute}`);
        const raw = xml.slice(index, end);
        if (/[<\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(raw)) {
          malformed(`Invalid character in attribute ${attribute}`);
        }
        attributes[attribute] = decodeXml(
          raw.replace(/\r\n?/g, "\n").replace(/[\t\n]/g, " "),
          `attribute ${attribute}`
        );
        index = end + 1;
      }

      nodeCount += 1;
      if (nodeCount > MAX_XML_NODES) {
        throw new Error(`Maximum XML element count of ${MAX_XML_NODES} exceeded.`);
      }

      const node = { name, attributes, children: [], text: "" };
      if (stack.length > 0) stack.at(-1).children.push(node);
      else if (root === null) root = node;
      else malformed("Multiple root elements");

      if (!selfClosing) {
        if (stack.length + 1 > MAX_XML_DEPTH) {
          throw new Error("Maximum nested tags exceeded.");
        }
        stack.push(node);
      }
      continue;
    }

    const end = xml.indexOf("<", index);
    const textEnd = end < 0 ? xml.length : end;
    const raw = xml.slice(index, textEnd);
    if (raw.includes("]]>")) malformed("Invalid XML character data");
    assertXmlCharacters(raw, "character data");
    if (stack.length === 0) {
      if (/[^\t\n\r ]/.test(raw)) malformed("Text is not allowed outside the root element");
    } else {
      stack.at(-1).text += decodeXml(raw.replace(/\r\n?/g, "\n"), "text node");
    }
    index = textEnd;
  }

  if (stack.length > 0) malformed(`Unclosed element ${stack.at(-1).name}`);
  if (!root) malformed("Missing root element");
  return root;
}

function childrenNamed(node, name) {
  return node.children.filter((child) => child.name === name);
}

function attribute(node, name) {
  return node.attributes[name];
}

function textOf(node) {
  if (!node || typeof node !== "object") return "";
  const message = attribute(node, "message");
  const type = attribute(node, "type");
  return [type, message, node.text]
    .filter((item) => typeof item === "string" && item.trim())
    .join(": ")
    .slice(0, MAX_ERROR_LENGTH);
}

function fail(message) {
  throw new Error(`JUnit import failed: ${message}`);
}

function requiredString(value, name, max = 256) {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    fail(`${name} must be a non-empty string of at most ${max} characters.`);
  }

  return value.trim();
}

function duration(value, location) {
  if (value === undefined || value === null || value === "") return 0;

  const seconds = Number(value);

  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86400 * 365) {
    fail(`Invalid duration at ${location}.`);
  }

  return Math.round(seconds * 1000);
}

function stableId(projectId, identity, occurrence) {
  return createHash("sha256")
    .update(`${projectId}\0${identity}\0${occurrence}`, "utf8")
    .digest("hex");
}

export function importJUnitXml(xml, metadata) {
  if (typeof xml !== "string" || !xml.trim()) {
    fail("The XML input is empty.");
  }

  xml = xml.replace(/^\uFEFF/, "");

  if (Buffer.byteLength(xml, "utf8") > MAX_XML_BYTES) {
    fail(`XML input exceeds the ${MAX_XML_BYTES} byte limit.`);
  }

  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    fail("DOCTYPE and entity declarations are not supported.");
  }

  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    fail("Run metadata is required.");
  }

  const projectId = requiredString(metadata.projectId, "projectId");
  const project = requiredString(metadata.project, "project");
  const branch = requiredString(metadata.branch, "branch");
  const commitSha = requiredString(metadata.commitSha, "commitSha");
  const runId = requiredString(metadata.runId, "runId");
  const startedAt = requiredString(metadata.startedAt, "startedAt");
  const completedAt = requiredString(metadata.completedAt, "completedAt");

  let root;
  try {
    root = parseXml(xml);
  } catch (error) {
    fail(error.message);
  }

  if (root.name !== "testsuites" && root.name !== "testsuite") {
    fail("Expected a testsuite or testsuites root element.");
  }

  const results = [];
  const occurrences = new Map();

  function visitSuite(suite) {
    if (suite.name !== "testsuite") fail("Invalid testsuite element.");

    for (const testcase of childrenNamed(suite, "testcase")) {
      if (results.length >= MAX_RESULTS) {
        fail(`A run cannot contain more than ${MAX_RESULTS} test cases.`);
      }

      const title = requiredString(attribute(testcase, "name"), "testcase name", 4096);
      const className = typeof attribute(testcase, "classname") === "string"
        ? attribute(testcase, "classname").trim()
        : "";

      const file = typeof attribute(testcase, "file") === "string" &&
        attribute(testcase, "file").trim()
        ? attribute(testcase, "file").trim()
        : className || project;

      const identity = `${className}\0${file}\0${title}`;
      const occurrence = occurrences.get(identity) ?? 0;
      occurrences.set(identity, occurrence + 1);

      const failures = childrenNamed(testcase, "failure");
      const errors = childrenNamed(testcase, "error");
      const skipped = childrenNamed(testcase, "skipped");

      let status = "passed";
      let errorMessage;

      if (failures.length > 0 || errors.length > 0) {
        status = "failed";
        errorMessage = [...failures, ...errors]
          .map(textOf)
          .filter(Boolean)
          .join("\n")
          .slice(0, MAX_ERROR_LENGTH) || "Test failed.";
      } else if (skipped.length > 0) {
        status = "skipped";
      }

      results.push({
        testId: stableId(projectId, identity, occurrence),
        title,
        file,
        project,
        status,
        durationMs: duration(attribute(testcase, "time"), `testcase "${title}"`),
        retry: 0,
        ...(errorMessage ? { errorMessage } : {})
      });
    }

    for (const child of childrenNamed(suite, "testsuite")) visitSuite(child);
  }

  const suites = root.name === "testsuite"
    ? [root]
    : childrenNamed(root, "testsuite");

  for (const suite of suites) visitSuite(suite);

  if (results.length === 0) {
    fail("No test cases were found.");
  }

  const status = results.some((result) => result.status === "failed")
    ? "failed"
    : "passed";

  const run = {
    schemaVersion: RESULT_SCHEMA_VERSION,
    status,
    runId,
    projectId,
    commitSha,
    branch,
    startedAt,
    completedAt,
    ...(metadata.provenance === undefined ? {} : { provenance: metadata.provenance }),
    results
  };

  const checked = validateTestRun(run);

  if (!checked.valid) {
    fail(
      `Generated evidence failed Test Evidence Release Gate validation: ${
        checked.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")
      }`
    );
  }

  return checked.data;
}
