#!/usr/bin/env node
/**
 * Deterministic, zero-dependency Manifest V3 browser extension builder & packager.
 * Supports Chrome Web Store (`chrome`), Firefox Add-ons / AMO (`firefox`), and Microsoft Edge Add-ons (`edge`).
 *
 * Usage:
 *   node extension/scripts/build-extension.mjs
 *   node extension/scripts/build-extension.mjs --target firefox --zip ./character-card-toolkit-firefox-v1.0.0.zip --source-zip ./character-card-toolkit-firefox-source-v1.0.0.zip
 *   node extension/scripts/build-extension.mjs --target edge --zip ./character-card-toolkit-edge-v1.0.0.zip
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXT_DIR = resolve(__dirname, '..');
const REPO_ROOT = resolve(EXT_DIR, '..');

function parseArg(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return null;
}

const VALID_TARGETS = new Set(['chrome', 'firefox', 'edge']);

function build() {
  const argv = process.argv.slice(2);
  const target = parseArg(argv, '--target') ?? 'chrome';
  if (!VALID_TARGETS.has(target)) {
    throw new Error(`Invalid --target "${target}". Expected one of: chrome, firefox, edge`);
  }

  const zipArg = parseArg(argv, '--zip');
  const sourceZipArg = parseArg(argv, '--source-zip');
  const distDir =
    target === 'chrome' ? join(EXT_DIR, 'dist') : join(EXT_DIR, `dist-${target}`);

  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });

  // 1. Compile browser TypeScript modules (core + extension UI)
  const tscBin = join(REPO_ROOT, 'node_modules', '.bin', 'tsc');
  execFileSync(
    tscBin,
    ['-p', join(EXT_DIR, 'tsconfig.json'), '--outDir', join(distDir, 'js')],
    {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    },
  );

  // 2. Copy static Manifest V3 assets
  for (const file of ['manifest.json', 'popup.html', 'workspace.html', 'styles.css']) {
    cpSync(join(EXT_DIR, file), join(distDir, file));
  }
  for (const dir of ['icons', '_locales']) {
    cpSync(join(EXT_DIR, dir), join(distDir, dir), { recursive: true });
  }

  // 3. Apply browser-specific manifest & UTM adaptations
  const manifestPath = join(distDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  if (target === 'firefox') {
    manifest.homepage_url =
      'https://rubii.ai/tools/character-card-converter?utm_source=firefox_amo&utm_medium=extension';
    manifest.browser_specific_settings = {
      gecko: {
        id: 'character-card-toolkit@rubii.ai',
        strict_min_version: '109.0',
        data_collection_permissions: {
          required: ['none'],
        },
      },
    };
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    for (const htmlFile of ['popup.html', 'workspace.html']) {
      const p = join(distDir, htmlFile);
      const updated = readFileSync(p, 'utf8').replaceAll(
        'utm_source=chrome_web_store',
        'utm_source=firefox_amo',
      );
      writeFileSync(p, updated, 'utf8');
    }
  } else if (target === 'edge') {
    manifest.homepage_url =
      'https://rubii.ai/tools/character-card-converter?utm_source=edge_addons&utm_medium=extension';
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    for (const htmlFile of ['popup.html', 'workspace.html']) {
      const p = join(distDir, htmlFile);
      const updated = readFileSync(p, 'utf8').replaceAll(
        'utm_source=chrome_web_store',
        'utm_source=edge_addons',
      );
      writeFileSync(p, updated, 'utf8');
    }
  }

  // 4. Guardrail sanity checks on built manifest
  const finalManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (finalManifest.manifest_version !== 3) {
    throw new Error('Manifest must be Manifest V3');
  }
  if (Array.isArray(finalManifest.permissions) && finalManifest.permissions.length > 0) {
    throw new Error(`Expected zero permissions, got: ${JSON.stringify(finalManifest.permissions)}`);
  }
  if (finalManifest.host_permissions && finalManifest.host_permissions.length > 0) {
    throw new Error('host_permissions must not be declared');
  }
  if (target === 'firefox' && !finalManifest.browser_specific_settings?.gecko?.id) {
    throw new Error('Firefox manifest missing browser_specific_settings.gecko.id');
  }

  console.log(`Built clean MV3 extension (${target}) to ${distDir}`);

  // 5. Optional clean ZIP packaging (root = manifest.json)
  if (zipArg) {
    const zipTarget = resolve(zipArg);
    mkdirSync(dirname(zipTarget), { recursive: true });
    if (existsSync(zipTarget)) rmSync(zipTarget, { force: true });
    const pyScript = `
import pathlib, sys, zipfile
src = pathlib.Path(sys.argv[1])
dst = pathlib.Path(sys.argv[2])
with zipfile.ZipFile(dst, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for p in sorted(src.rglob("*")):
        if p.is_file():
            rel = p.relative_to(src).as_posix()
            zf.write(p, rel)
print(f"Packaged {dst} ({dst.stat().st_size} bytes)")
`;
    execFileSync('python3', ['-c', pyScript, distDir, zipTarget], { stdio: 'inherit' });
  }

  // 6. Optional clean source code ZIP for AMO reviewers
  if (sourceZipArg) {
    const srcZipTarget = resolve(sourceZipArg);
    mkdirSync(dirname(srcZipTarget), { recursive: true });
    if (existsSync(srcZipTarget)) rmSync(srcZipTarget, { force: true });
    const pySourceScript = `
import pathlib, sys, zipfile
root = pathlib.Path(sys.argv[1])
dst = pathlib.Path(sys.argv[2])
include_files = [
    "LICENSE",
    "README.md",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "tsconfig.test.json",
]
include_dirs = ["src", "test", "extension"]
skip_parts = {"node_modules", ".git", "dist", "dist-firefox", "dist-edge", "dist-test"}
with zipfile.ZipFile(dst, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for name in include_files:
        p = root / name
        if p.is_file():
            zf.write(p, name)
    for d in include_dirs:
        base = root / d
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*")):
            if not p.is_file():
                continue
            rel = p.relative_to(root)
            if any(part in skip_parts for part in rel.parts):
                continue
            zf.write(p, rel.as_posix())
print(f"Packaged source archive {dst} ({dst.stat().st_size} bytes)")
`;
    execFileSync('python3', ['-c', pySourceScript, REPO_ROOT, srcZipTarget], { stdio: 'inherit' });
  }
}

build();
