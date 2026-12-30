#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(await readFile(path.join(projectRoot, 'package.json'), 'utf8'));
const npmCli = process.env.npm_execpath;

if (!npmCli) {
  throw new Error('Run this command through `npm run sbom` so the active npm CLI can be resolved.');
}

const result = spawnSync(process.execPath, [
  npmCli,
  'sbom',
  '--package-lock-only',
  '--sbom-format=cyclonedx'
], {
  cwd: projectRoot,
  encoding: 'utf8',
  windowsHide: true,
  maxBuffer: 16 * 1024 * 1024
});

if (result.error) throw new Error(`Could not start npm SBOM generation: ${result.error.message}`);
if (result.status !== 0) {
  throw new Error(`npm SBOM generation failed: ${(result.stderr || result.stdout).trim()}`);
}

let sbom;
try {
  sbom = JSON.parse(result.stdout);
} catch (error) {
  throw new Error(`npm returned invalid SBOM JSON: ${error.message}`);
}

if (sbom.bomFormat !== 'CycloneDX' || !Array.isArray(sbom.components)) {
  throw new Error('npm returned an unexpected SBOM format.');
}


if (packageJson.license !== 'Apache-2.0') {
  throw new Error(`Expected Apache-2.0 project licence, found: ${packageJson.license}`);
}
if (!sbom.metadata?.component) {
  throw new Error('SBOM project component metadata is missing.');
}

sbom.metadata.component.licenses = [{
  license: {
    id: packageJson.license
  }
}];
const outputDirectory = path.join(projectRoot, 'sbom');
const outputPath = path.join(outputDirectory, `${packageJson.name}-${packageJson.version}.cdx.json`);
await mkdir(outputDirectory, { recursive: true });
await writeFile(outputPath, `${JSON.stringify(sbom, null, 2)}\n`, { encoding: 'utf8', flag: 'w' });

console.log(`PASS CycloneDX ${sbom.specVersion} SBOM: ${path.relative(projectRoot, outputPath)}`);
console.log(`Components: ${sbom.components.length}`);
