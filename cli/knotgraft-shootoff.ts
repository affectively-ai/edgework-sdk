#!/usr/bin/env bun
/**
 * Edgework CLI — knotgraft syzygy shootoff.
 *
 * The renewed shootoff. Fires HTTP + TCP + UDP from a pre-armed
 * magazine cannon (persistent sockets, pre-encoded envelopes, single
 * barrier) and reports perceived latency + winner distribution.
 *
 * Compare against:
 *   - `knotgraft:bench`          (single-transport baseline)
 *   - `knotgraft:bench-diversity` (sequentialism — three async starts)
 *
 * This one is the real Aeon model — all at the same time.
 *
 *   edgework knotgraft:shootoff --bytes 800 --iters 200
 *   edgework knotgraft:shootoff --file KRAS.fasta --iters 100
 */

import { readFileSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { resolve as resolvePath } from 'node:path';
import { startKnotgraftFabric } from '@a0n/gnosis/knotgraft-fabric-server';
import { KnotgraftSyzygyCannon } from '@a0n/gnosis/knotgraft-syzygy-cannon';

interface Args {
  file?: string;
  bytes?: number;
  iters: number;
  laneCount: number;
  httpPort: number;
  tcpPort: number;
  udpPort: number;
  rustPort: number;
  rustUdpPort: number;
  /** Path to the Rust knotgraft_fabric (HTTP) binary. */
  rustBin: string | null;
  /** Path to the Rust knotgraft_fabric_udp (UDP) binary. */
  rustUdpBin: string | null;
  json: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = {
    iters: 50,
    laneCount: 16,
    httpPort: 17803,
    tcpPort: 14248,
    udpPort: 14249,
    rustPort: 17804,
    rustUdpPort: 17805,
    rustBin: resolvePath(
      process.cwd(),
      '../../open-source/bitwise/target/release-fast/knotgraft_fabric',
    ),
    rustUdpBin: resolvePath(
      process.cwd(),
      '../../open-source/bitwise/target/release-fast/knotgraft_fabric_udp',
    ),
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--file':
      case '-f':
        args.file = argv[++i];
        break;
      case '--bytes':
        args.bytes = Number(argv[++i]);
        break;
      case '--iters':
        args.iters = Number(argv[++i]) || 50;
        break;
      case '--k':
        args.laneCount = Number(argv[++i]) || 16;
        break;
      case '--http-port':
        args.httpPort = Number(argv[++i]);
        break;
      case '--tcp-port':
        args.tcpPort = Number(argv[++i]);
        break;
      case '--udp-port':
        args.udpPort = Number(argv[++i]);
        break;
      case '--rust-port':
        args.rustPort = Number(argv[++i]);
        break;
      case '--rust-bin':
        args.rustBin = argv[++i] ?? null;
        break;
      case '--no-rust':
        args.rustBin = null;
        args.rustUdpBin = null;
        break;
      case '--rust-udp-port':
        args.rustUdpPort = Number(argv[++i]);
        break;
      case '--rust-udp-bin':
        args.rustUdpBin = argv[++i] ?? null;
        break;
      case '--no-rust-udp':
        args.rustUdpBin = null;
        break;
      case '--json':
        args.json = true;
        break;
    }
  }
  return args;
}

function synthetic(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 53) & 0xff;
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let bytes: Uint8Array;
  if (args.file) {
    const buf = readFileSync(args.file);
    bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } else if (args.bytes !== undefined) {
    bytes = synthetic(args.bytes);
  } else {
    bytes = synthetic(800);
  }
  const canUdp = bytes.byteLength <= 1200;

  const cipherPassphrase = process.env['KNOTGRAFT_CIPHER_PASSPHRASE'] ?? 'shootoff-bench-key';

  const handle = await startKnotgraftFabric({
    httpPort: args.httpPort,
    flowTcpPort: args.tcpPort,
    flowUdpPort: args.udpPort,
    defaultTenant: { hi: 0xdead_beef, lo: 0xcafe_babe },
    laneCount: args.laneCount,
    emitSql: false,
    laceyCipher: { passphrase: cipherPassphrase },
  });

  // Optionally spawn the Rust HTTP fabric as a fourth lane.
  let rustProc: ChildProcess | null = null;
  if (args.rustBin) {
    try {
      rustProc = spawn(args.rustBin, [], {
        env: {
          ...process.env,
          KNOTGRAFT_HTTP_PORT: String(args.rustPort),
          KNOTGRAFT_LANE_COUNT: String(args.laneCount),
        },
        stdio: ['ignore', 'inherit', 'inherit'],
      });
      await new Promise((r) => setTimeout(r, 250));
    } catch (err) {
      console.warn('[shootoff] rust lane disabled:', err instanceof Error ? err.message : err);
      rustProc = null;
    }
  }

  // Optionally spawn the Rust UDP fabric as a fifth lane.
  let rustUdpProc: ChildProcess | null = null;
  if (args.rustUdpBin && canUdp) {
    try {
      rustUdpProc = spawn(args.rustUdpBin, [], {
        env: {
          ...process.env,
          KNOTGRAFT_UDP_PORT: String(args.rustUdpPort),
          KNOTGRAFT_LANE_COUNT: String(args.laneCount),
        },
        stdio: ['ignore', 'inherit', 'inherit'],
      });
      await new Promise((r) => setTimeout(r, 250));
    } catch (err) {
      console.warn('[shootoff] rust-udp lane disabled:', err instanceof Error ? err.message : err);
      rustUdpProc = null;
    }
  }

  try {
    const cannon = new KnotgraftSyzygyCannon({
      http: { baseUrl: `http://127.0.0.1:${args.httpPort}`, token: 'shootoff' },
      httpRust: rustProc
        ? { baseUrl: `http://127.0.0.1:${args.rustPort}`, token: 'shootoff' }
        : undefined,
      tcpFlow: { host: '127.0.0.1', port: args.tcpPort },
      udpFlow: canUdp ? { host: '127.0.0.1', port: args.udpPort } : undefined,
      udpFlowRust: rustUdpProc
        ? { host: '127.0.0.1', port: args.rustUdpPort }
        : undefined,
      legTimeoutMs: 5_000,
      laceyCipher: { passphrase: cipherPassphrase },
    });

    // Preconnect: TCP handshake, UDP bind, HTTP keep-alive warmup.
    await cannon.arm();

    // Burn-in: a few rounds so every socket is hot. Unique payloads
    // so the server dedup cache doesn't short-circuit real work.
    for (let i = 0; i < 5; i++) {
      const w = synthetic(bytes.byteLength + i + 1);
      await cannon.fire(w);
    }

    const winnerCounts = { http: 0, httpRust: 0, tcpFlow: 0, udpFlow: 0, udpFlowRust: 0 };
    const winnerLatencies: number[] = [];
    const legLatencies: Record<'http' | 'httpRust' | 'tcpFlow' | 'udpFlow' | 'udpFlowRust', number[]> = {
      http: [],
      httpRust: [],
      tcpFlow: [],
      udpFlow: [],
      udpFlowRust: [],
    };
    const dedupHits: Record<'http' | 'httpRust' | 'tcpFlow' | 'udpFlow' | 'udpFlowRust', number> = {
      http: 0,
      httpRust: 0,
      tcpFlow: 0,
      udpFlow: 0,
      udpFlowRust: 0,
    };

    for (let i = 0; i < args.iters; i++) {
      const payload = new Uint8Array(bytes);
      payload[payload.length - 1] = (i * 101) & 0xff; // unique per iter
      const r = await cannon.fire(payload);
      winnerCounts[r.winner] += 1;
      winnerLatencies.push(r.winnerElapsedMs);
      for (const leg of r.legs) {
        if (leg.status === 'winner' || leg.status === 'runner-up') {
          legLatencies[leg.transport].push(leg.elapsedMs);
          if (leg.deduped) dedupHits[leg.transport] += 1;
        }
      }
    }

    await cannon.close();

    function mean(arr: number[]): number {
      return arr.length === 0 ? 0 : arr.reduce((a, b) => a + b, 0) / arr.length;
    }
    function pct(arr: number[], p: number): number {
      if (arr.length === 0) return 0;
      const sorted = [...arr].sort((a, b) => a - b);
      return sorted[Math.floor((p / 100) * (sorted.length - 1))]!;
    }

    if (args.json) {
      console.log(
        JSON.stringify(
          {
            payloadBytes: bytes.byteLength,
            iters: args.iters,
            winner: {
              counts: winnerCounts,
              meanMs: mean(winnerLatencies),
              p50Ms: pct(winnerLatencies, 50),
              p99Ms: pct(winnerLatencies, 99),
            },
            legs: {
              http: { mean: mean(legLatencies.http), p50: pct(legLatencies.http, 50) },
              tcpFlow: { mean: mean(legLatencies.tcpFlow), p50: pct(legLatencies.tcpFlow, 50) },
              udpFlow: { mean: mean(legLatencies.udpFlow), p50: pct(legLatencies.udpFlow, 50) },
            },
            dedupHits,
          },
          null,
          2,
        ),
      );
      return;
    }

    console.log('# knotgraft — Aeon syzygy shootoff (pre-armed magazine cannon)');
    console.log('');
    console.log(
      `Payload: ${bytes.byteLength} B, iters: ${args.iters}, lanes: ${args.laneCount}, UDP armed: ${canUdp}`,
    );
    console.log('');
    console.log('## Winners (FORK all at same time → RACE first, receiver FOLDs dupes)');
    console.log('');
    console.log('| Transport | Wins | % of iters |');
    console.log('|-----------|-----:|-----------:|');
    for (const t of ['http', 'httpRust', 'tcpFlow', 'udpFlow', 'udpFlowRust'] as const) {
      const p = ((winnerCounts[t] / args.iters) * 100).toFixed(1);
      console.log(`| ${t.padEnd(9)} | ${String(winnerCounts[t]).padStart(4)} | ${p}% |`);
    }
    console.log('');
    console.log('## Perceived latency (first valid arrival)');
    console.log('');
    console.log('| Metric | Value |');
    console.log('|--------|------:|');
    console.log(`| mean   | ${mean(winnerLatencies).toFixed(2)} ms |`);
    console.log(`| p50    | ${pct(winnerLatencies, 50).toFixed(2)} ms |`);
    console.log(`| p99    | ${pct(winnerLatencies, 99).toFixed(2)} ms |`);
    console.log('');
    console.log('## Per-leg latency (all legs are always fired)');
    console.log('');
    console.log('| Transport | mean ms | p50 ms | p99 ms | dedup hits |');
    console.log('|-----------|--------:|-------:|-------:|-----------:|');
    for (const t of ['http', 'httpRust', 'tcpFlow', 'udpFlow', 'udpFlowRust'] as const) {
      const arr = legLatencies[t];
      if (arr.length === 0) {
        console.log(`| ${t.padEnd(9)} | —      | —     | —     | —         |`);
        continue;
      }
      console.log(
        `| ${t.padEnd(9)} | ${mean(arr).toFixed(2)} | ${pct(arr, 50).toFixed(2)} | ${pct(arr, 99).toFixed(2)} | ${dedupHits[t]}/${args.iters} |`,
      );
    }
  } finally {
    await handle.close();
    if (rustProc) rustProc.kill('SIGTERM');
    if (rustUdpProc) rustUdpProc.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('ERROR:', err instanceof Error ? err.message : err);
  process.exit(1);
});
