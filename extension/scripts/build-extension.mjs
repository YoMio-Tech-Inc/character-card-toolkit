#!/usr/bin/env node
/**
 * Deterministic, zero-dependency Manifest V3 Chrome Extension builder & packager.
 *
 * Usage:
 *   node extension/scripts/build-extension.mjs
 *   node extension/scripts/build-extension.mjs --zip /tmp/rubii-chrome-ext/character-card-toolkit-cws-v1.0.0.zip
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_DIR = resolve(__dirname, '..');
const REPO_ROOT = resolve(EXT_DIR, '..');
const DIST_DIR = join(EXT_DIR, 'dist');

function parseZipArg(argv) {
  const idx = argv.indexOf('--zip');
  if (idx >= 0 && argv[idx + 1]) {
    return resolve(argv[idx + 1]);
  }
  return null;
}

function build() {
  rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(DIST_DIR, { recursive: true });

  // 1. Compile browser TypeScript modules (core + extension UI)
  const tscBin = join(REPO_ROOT, 'node_modules', '.bin', 'tsc');
  execFileSync(tscBin, ['-p', join(EXT_DIR, 'tsconfig.json')], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });

  // 2. Copy static Manifest V3 assets
  for (const file of ['manifest.json', 'popup.html', 'workspace.html', 'styles.css']) {
    cpSync(join(EXT_DIR, file), join(DIST_DIR, file));
  }
  for (const dir of ['icons', '_locales']) {
    cpSync(join(EXT_DIR, dir), join(DIST_DIR, dir), { recursive: true });
  }

  // 3. Guardrail sanity checks on built manifest
  const manifest = JSON.parse(readFileSync(join(DIST_DIR, 'manifest.json'), 'utf8'));
  if (manifest.manifest_version !== 3) {
    throw new Error('Manifest must be Manifest V3');
  }
  if (Array.isArray(manifest.permissions) && manifest.permissions.length > 0) {
    throw new Error(`Expected zero permissions, got: ${JSON.stringify(manifest.permissions)}`);
  }
  if (manifest.host_permissions && manifest.host_permissions.length > 0) {
    throw new Error('host_permissions must not be declared');
  }

  console.log(`Built clean MV3 extension to ${DIST_DIR}`);

  // 4. Optional clean ZIP packaging (root = manifest.json)
  const zipTarget = parseZipArg(process.argv.slice(2));
  if (zipTarget) {
    mkdirSync(dirname(zipTarget), { recursive: true });
    if (existsSync(zipTarget)) rmSync(zipTarget, { force: true });
    // Use Python stdlib zipfile for reproducible, cross-platform ZIP creation
    const pyScript = `
import os, pathlib, sys, zipfile
src = pathlib.Path(sys.argv[1])
dst = pathlib.Path(sys.argv[2])
with zipfile.ZipFile(dst, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for p in sorted(src.rglob("*")):
        if p.is_file():
            rel = p.relative_to(src).as_posix()
            zf.write(p, rel)
print(f"Packaged {dst} ({dst.stat().st_size} bytes)")
`;
    execFileSync('python3', ['-c', pyScript, DIST_DIR, zipTarget], { stdio: 'inherit' });
  }
}

build();
