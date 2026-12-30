#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = await mkdtemp(path.join(os.tmpdir(), 'test-evidence-release-gate-package-check-'));

const npmCli = path.join(
  path.dirname(process.execPath),
  'node_modules',
  'npm',
  'bin',
  'npm-cli.js'
);

if (process.platform === 'win32' && !existsSync(npmCli)) {
  throw new Error(`npm CLI entry point not found: ${npmCli}`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
    ...options
  });

  if (result.error) throw result.error;

  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed (${result.status}).\n${result.stdout}\n${result.stderr}`
    );
  }

  return result.stdout.trim();
}

function runNpm(args, cwd = root) {
  if (process.platform === 'win32') {
    return run(process.execPath, [npmCli, ...args], { cwd });
  }

  return run('npm', args, { cwd });
}

try {
  const packed = JSON.parse(
    runNpm(['pack', '--json', '--pack-destination', temp])
  );

  if (!Array.isArray(packed) || packed.length !== 1 || !packed[0].filename) {
    throw new Error('npm pack did not return exactly one package artifact.');
  }

  const tarball = path.join(temp, packed[0].filename);
  const consumer = path.join(temp, 'consumer');

  await mkdir(consumer, { recursive: true });

  runNpm([
    'install',
    '--offline',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--no-save',
    tarball,
    '--prefix',
    consumer
  ], root);

  const packageDirectory = path.join(
    consumer,
    'node_modules',
    'test-evidence-release-gate'
  );

  const pkg = JSON.parse(
    await readFile(path.join(packageDirectory, 'package.json'), 'utf8')
  );

  const expected = pkg.version;
  const cliEntry = path.join(packageDirectory, 'app', 'cli.mjs');

  if (!existsSync(cliEntry)) {
    throw new Error(`Installed CLI entry point is missing: ${cliEntry}`);
  }

  if (process.platform === 'win32') {
    const binShim = path.join(
      consumer,
      'node_modules',
      '.bin',
      'test-evidence-release-gate.cmd'
    );

    if (!existsSync(binShim)) {
      throw new Error(`Installed Windows CLI shim is missing: ${binShim}`);
    }
  }

  const versionOutput = run(
    process.execPath,
    [cliEntry, '--version'],
    { cwd: consumer }
  );

  if (versionOutput !== `Test Evidence Release Gate ${expected}`) {
    throw new Error(`Unexpected installed CLI version output: ${versionOutput}`);
  }

  run(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { validateTestRun } from 'test-evidence-release-gate/schema'; if (typeof validateTestRun !== 'function') process.exit(2);"
    ],
    { cwd: consumer }
  );

  console.log(`PASS packed consumer install (${expected})`);
  console.log('PASS installed CLI entry point');
  console.log('PASS installed npm bin registration');
  console.log('PASS schema package export');
} finally {
  await rm(temp, { recursive: true, force: true });
}