#!/usr/bin/env node
import process from "node:process";
import { assessNodeRuntime } from "../packages/core/runtime-support.mjs";

const runtime = assessNodeRuntime(process.versions.node);
console.log("Test Evidence Release Gate CLI environment check\n");
console.log(`${runtime.supported ? "PASS" : "FAIL"} Node.js ${process.versions.node} (${runtime.supported ? "supported LTS release line" : runtime.message})`);
if (runtime.supported && !runtime.securityCurrent) {
  console.log(`WARN ${runtime.message}`);
}
if (!runtime.supported) process.exitCode = 1;

try {
  await import("../packages/junit/importer.mjs");
  console.log("PASS Built-in JUnit XML importer is loadable");
} catch (error) {
  console.log(`FAIL JUnit XML importer could not be loaded: ${error.message}`);
  process.exitCode = 1;
}

try {
  await import("../packages/schema/index.mjs");
  console.log("PASS Test Evidence Release Gate evidence schema is loadable");
} catch (error) {
  console.log(`FAIL Evidence schema could not be loaded: ${error.message}`);
  process.exitCode = 1;
}

if (!/^[\x21-\x7e]{24,256}$/.test(process.env.TEST_EVIDENCE_RELEASE_GATE_ADMIN_KEY || "")) {
  console.log("INFO Optional API administrator key is not configured; the CLI does not need it.");
} else {
  console.log("PASS Optional API administrator key format is valid");
}

if (process.exitCode) {
  console.log("\nResolve the failed checks before using Test Evidence Release Gate.");
} else {
  console.log("\nCLI environment checks completed.");
}
