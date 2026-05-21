#!/usr/bin/env bun
/**
 * Edgework CLI — knotgraft Aeon-diversity bench.
 *
 * Fires the same payload over HTTP + TCP Flow + UDP Flow
 * **simultaneously** and measures perceived latency — first valid
 * arrival wins. Receiver deduplicates by content-addressed entity id,
 * so duplicate arrivals are free confirmation rather than wasted work.
 *
 * Baselines:  individual transport latency (from bench-bench).
 * Diversity:  FORK all, RACE to first valid, FOLD at receiver.
 *
 *   edgework knotgraft:bench-diversity --bytes 65536 --iters 50
 *   edgework knotgraft:bench-diversity --file KRAS.fasta --iters 100
 */

import { readFileSync } from 'node:fs';
import { startKnotgraftFabric } from '@a0n/gnosis/knotgraft-fabric-server';
import { KnotgraftDiversityClient } from '@a0n/gnosis/knotgraft-diversity-client';

interface Args {
  file?: string;
  bytes?: number;
  iters: number;
  laneCount: number;
  httpPort: number;
  tcpPort: number;
  udpPort: number;
  json: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = {
    iters: 30,
    laneCount: 16,
    httpPort: 17802,
    tcpPort: 14246,
    udpPort: 14247,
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
        args.iters = Number(argv[++i]) || 30;
        break;
      case '--k':
      case '--lane-count':
        args.laneCount = Number(argv[++i]) || 16;
        break;
      case '--http-port':
        args.httpPort = Number(argv[++i]) || args.httpPort;
        break;
      case '--tcp-port':
        args.tcpPort = Number(argv[++i]) || args.tcpPort;
        break;
      case '--udp-port':
        args.udpPort = Number(argv[++i]) || args.udpPort;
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
    bytes = synthetic(65536);
  }

  // UDP MTU cap: only fire UDP if payload fits. Otherwise let it
  // time out naturally (the diversity client handles that fine).
  const canUdp = bytes.byteLength <= 1200;

  const handle = await startKnotgraftFabric({
    httpPort: args.httpPort,
    flowTcpPort: args.tcpPort,
    flowUdpPort: args.udpPort,
    defaultTenant: { hi: 0xdead_beef, lo: 0xcafe_babe },
    laneCount: args.laneCount,
    emitSql: false,
  });

  try {
    const client = new KnotgraftDiversityClient({
      http: { baseUrl: `http://127.0.0.1:${args.httpPort}`, token: 'bench-token' },
      tcpFlow: { host: '127.0.0.1', port: args.tcpPort },
      udpFlow: canUdp ? { host: '127.0.0.1', port: args.udpPort } : undefined,
      httpHeadStartMs: 0,
      legTimeoutMs: 5_000,
    });

    // Warm up (fills server-side dedup for fair subsequent runs? no —
    // dedup is keyed on payload content, so warmup reuses the cache.
    // Use a different warmup payload.)
    const warmup = synthetic(bytes.byteLength + 1);
    await client.ingest(warmup);
    await client.ingest(warmup);

    // Actual measurements.
    const winnerCounts = { http: 0, tcpFlow: 0, udpFlow: 0 };
    const winnerLatencies: number[] = [];
    const dedupPerTransport = { http: 0, tcpFlow: 0, udpFlow: 0 };
    const allLegLatencies: Record<string, number[]> = {
      http: [],
      tcpFlow: [],
      udpFlow: [],
    };

    for (let i = 0; i < args.iters; i++) {
      // Each iteration uses a unique payload so the dedup cache only
      // fires on duplicate arrivals within the SAME request.
      const payload = new Uint8Array(bytes);
      // Perturb one byte so every iteration has a unique content hash.
      payload[payload.length - 1] = i & 0xff;
      const res = await client.ingest(payload);
      winnerCounts[res.winner] += 1;
      winnerLatencies.push(res.winnerElapsedMs);
      for (const leg of res.legs) {
        if (leg.status === 'winner' || leg.status === 'runner-up') {
          allLegLatencies[leg.transport]!.push(leg.elapsedMs);
          if (leg.deduped) dedupPerTransport[leg.transport] += 1;
        }
      }
    }

    function mean(arr: number[]): number {
      if (arr.length === 0) return 0;
      return arr.reduce((a, b) => a + b, 0) / arr.length;
    }

    function p(arr: number[], pct: number): number {
      if (arr.length === 0) return 0;
      const sorted = [...arr].sort((a, b) => a - b);
      return sorted[Math.floor((pct / 100) * (sorted.length - 1))]!;
    }

    if (args.json) {
      console.log(
        JSON.stringify(
          {
            payloadBytes: bytes.byteLength,
            iters: args.iters,
            laneCount: args.laneCount,
            winner: {
              counts: winnerCounts,
              meanMs: mean(winnerLatencies),
              p50Ms: p(winnerLatencies, 50),
              p99Ms: p(winnerLatencies, 99),
            },
            legLatencies: {
              http: { mean: mean(allLegLatencies['http']!), p50: p(allLegLatencies['http']!, 50) },
              tcpFlow: { mean: mean(allLegLatencies['tcpFlow']!), p50: p(allLegLatencies['tcpFlow']!, 50) },
              udpFlow: { mean: mean(allLegLatencies['udpFlow']!), p50: p(allLegLatencies['udpFlow']!, 50) },
            },
            dedupCounts: dedupPerTransport,
          },
          null,
          2,
        ),
      );
      return;
    }

    console.log('# knotgraft — Aeon diversity bench');
    console.log('');
    console.log(`Payload: ${bytes.byteLength} bytes, iters: ${args.iters}, lanes: ${args.laneCount}, UDP enabled: ${canUdp}`);
    console.log('');
    console.log('## Winners (FORK all → RACE first)');
    console.log('');
    console.log('| Transport | Wins | % of iters |');
    console.log('|-----------|-----:|-----------:|');
    for (const t of ['http', 'tcpFlow', 'udpFlow'] as const) {
      const pct = ((winnerCounts[t] / args.iters) * 100).toFixed(1);
      console.log(`| ${t.padEnd(9)} | ${String(winnerCounts[t]).padStart(4)} | ${pct}% |`);
    }
    console.log('');
    console.log('## Perceived latency (first valid arrival)');
    console.log('');
    console.log(`| Metric | Value |`);
    console.log(`|--------|------:|`);
    console.log(`| mean   | ${mean(winnerLatencies).toFixed(2)} ms |`);
    console.log(`| p50    | ${p(winnerLatencies, 50).toFixed(2)} ms |`);
    console.log(`| p99    | ${p(winnerLatencies, 99).toFixed(2)} ms |`);
    console.log('');
    console.log('## Per-leg latency (when received — losers still arrive)');
    console.log('');
    console.log('| Transport | mean ms | p50 ms | dedup hits |');
    console.log('|-----------|--------:|-------:|-----------:|');
    for (const t of ['http', 'tcpFlow', 'udpFlow'] as const) {
      const arr = allLegLatencies[t]!;
      if (arr.length === 0) {
        console.log(`| ${t.padEnd(9)} | —      | —     | —         |`);
        continue;
      }
      console.log(
        `| ${t.padEnd(9)} | ${mean(arr).toFixed(2)} | ${p(arr, 50).toFixed(2)} | ${dedupPerTransport[t]}/${args.iters} |`,
      );
    }
    console.log('');
    console.log('Every request fires all available transports at once. The receiver');
    console.log('content-addresses each arrival and dedupes duplicates via the FNV-1a');
    console.log('entity hash, so late legs are free confirmations, not wasted work.');
    console.log('');
    console.log('Formal anchor: `THM-WIRE-TO-STORAGE-IS-SOUND` — region-parallel');
    console.log('determinism (matches knotgraph `race_deterministic`) is what makes');
    console.log('cross-transport content-address dedup sound.');
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error('ERROR:', err instanceof Error ? err.message : err);
  process.exit(1);
});
