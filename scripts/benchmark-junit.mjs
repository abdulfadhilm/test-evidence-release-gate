#!/usr/bin/env node
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { importJUnitXml } from '../packages/junit/importer.mjs';

const count = Number(process.argv[2] ?? 10000);
if (!Number.isSafeInteger(count) || count < 1 || count > 10000) {
  console.error('Usage: node scripts/benchmark-junit.mjs [1..10000]');
  process.exit(2);
}

const cases = Array.from({ length: count }, (_, index) =>
  `<testcase classname="test-evidence-release-gate.benchmark" name="case-${index}" time="0.001"/>`
).join('');
const xml = `<testsuites><testsuite name="benchmark" tests="${count}" failures="0">${cases}</testsuite></testsuites>`;
const memoryBefore = process.memoryUsage();
const started = performance.now();

const report = importJUnitXml(xml, {
  projectId: 'test-evidence-release-gate-benchmark',
  project: 'synthetic',
  branch: 'benchmark',
  commitSha: '0123456789abcdef0123456789abcdef01234567',
  runId: `benchmark-${count}`,
  startedAt: '2026-12-26T00:00:00.000Z',
  completedAt: '2026-12-26T00:00:01.000Z'
});

const elapsedMs = performance.now() - started;
const memoryAfter = process.memoryUsage();

if (report.results.length !== count) {
  throw new Error(`Expected ${count} imported results, received ${report.results.length}.`);
}

console.log(JSON.stringify({
  node: process.versions.node,
  testCases: count,
  xmlBytes: Buffer.byteLength(xml),
  importedResults: report.results.length,
  elapsedMs: Number(elapsedMs.toFixed(3)),
  heapUsedDeltaBytes: memoryAfter.heapUsed - memoryBefore.heapUsed,
  rssDeltaBytes: memoryAfter.rss - memoryBefore.rss,
  synthetic: true,
  serviceLevelObjective: null
}, null, 2));
