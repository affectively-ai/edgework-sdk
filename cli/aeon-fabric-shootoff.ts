#!/usr/bin/env bun
/**
 * Edgework CLI — aeon fabric shoot-off (native Rust cannon).
 *
 * Thin wrapper around the `aeon_fabric_shootoff` binary from
 * `open-source/bitwise`. Auto-builds on demand, forwards all args.
 *
 * Use this when you want the *native-Rust* cannon to race lanes — the
 * TS sibling in `knotgraft-shootoff.ts` (which spawns the Rust servers
 * but fires from a TS cannon) stays useful for the TS-vs-Rust-server
 * comparison; this one is Rust-client-vs-any-aeon-server.
 *
 *   edgework aeon:shootoff --host 127.0.0.1 \\
 *     --http-port 38412 --udp-port 38414 -n 50
 *
 * Compare against:
 *   - `knotgraft:shootoff` — TS cannon, auto-spawns Rust HTTP + UDP servers.
 *   - `knotgraft:bench`    — single-transport baseline.
 */

import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve as resolvePath } from 'node:path';

const BITWISE_ROOT = resolvePath(
  import.meta.dir ?? process.cwd(),
  '../../../open-source/bitwise',
);
const BINARY_PATH = resolvePath(
  BITWISE_ROOT,
  'target/release-fast/aeon_fabric_shootoff',
);

function ensureBinary(): void {
  if (existsSync(BINARY_PATH)) return;
  console.error(
    `[aeon:shootoff] binary not found at ${BINARY_PATH} — running cargo build`,
  );
  const build = spawnSync(
    'cargo',
    [
      'build',
      '--profile',
      'release-fast',
      '--bin',
      'aeon_fabric_shootoff',
    ],
    { cwd: BITWISE_ROOT, stdio: 'inherit' },
  );
  if (build.status !== 0) {
    console.error(`[aeon:shootoff] cargo build failed (exit ${build.status})`);
    process.exit(build.status ?? 1);
  }
}

function main(): void {
  ensureBinary();
  const forwarded = process.argv.slice(2);
  const result = spawnSync(BINARY_PATH, forwarded, { stdio: 'inherit' });
  process.exit(result.status ?? 0);
}

main();
