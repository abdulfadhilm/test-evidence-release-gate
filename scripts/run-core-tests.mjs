import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const compilerPath = path.join(projectRoot, 'node_modules', 'typescript', 'bin', 'tsc');
const buildDirectory = await mkdtemp(path.join(os.tmpdir(), 'test-evidence-release-gate-core-tests-'));

async function copyJavaScriptModules(sourceDirectory, destinationDirectory) {
  await mkdir(destinationDirectory, { recursive: true });
  for (const entry of await readdir(sourceDirectory, { withFileTypes: true })) {
    const sourcePath = path.join(sourceDirectory, entry.name);
    const destinationPath = path.join(destinationDirectory, entry.name);
    if (entry.isDirectory()) {
      await copyJavaScriptModules(sourcePath, destinationPath);
    } else if (entry.isFile() && entry.name.endsWith('.mjs')) {
      await cp(sourcePath, destinationPath);
    }
  }
}

function run(command, args, label, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    windowsHide: true
  });
  if (result.error) throw new Error(`${label} could not start: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? 'unknown'}.`);
  }
}

async function typescriptFiles(directory) {
  return (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => path.join(directory, entry.name));
}

try {
  const sourcePaths = [
    ...await typescriptFiles(path.join(projectRoot, 'packages', 'core')),
    ...await typescriptFiles(path.join(projectRoot, 'packages', 'schema')),
    ...await typescriptFiles(path.join(projectRoot, 'tests', 'core'))
  ];

  run(process.execPath, [
    compilerPath,
    '--ignoreConfig',
    '--target', 'ES2022',
    '--module', 'NodeNext',
    '--moduleResolution', 'NodeNext',
    '--strict',
    '--skipLibCheck',
    '--types', 'node',
    '--rootDir', projectRoot,
    '--outDir', buildDirectory,
    ...sourcePaths
  ], 'Core test compilation', projectRoot);

  await copyJavaScriptModules(
    path.join(projectRoot, 'packages'),
    path.join(buildDirectory, 'packages')
  );
  await writeFile(path.join(buildDirectory, 'package.json'), '{"type":"module"}\n', 'utf8');

  const coreTests = [
    'comparison.spec.js',
    'policy.spec.js',
    'run-status-schema.spec.js',
    'run-status.spec.js',
    'schema.spec.js',
    'summary.spec.js'
  ].map((file) => path.join(buildDirectory, 'tests', 'core', file));

  run(process.execPath, ['--test', ...coreTests], 'Core tests', buildDirectory);
} finally {
  await rm(buildDirectory, { recursive: true, force: true });
}
