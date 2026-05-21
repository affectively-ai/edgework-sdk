#!/usr/bin/env bun
/**
 * Edgework CLI — knotgraft ingest.
 *
 * Sends raw bytes through the Prismatic Refraction wire protocol.
 *
 *   edgework knotgraft:ingest --file <path> [--k 16] [--emit-sql]
 *   edgework knotgraft:ingest --stdin [--k 16]
 *
 * Transport: HTTPS to the edgework API surface (`/api/knotgraft`) by
 * default. For multi-transport ingest (TCP/UDP Aeon Flow), run
 * the fabric server from `@a0n/gnosis/knotgraft-fabric-server` and
 * point `--base-url` at a local `http://localhost:7801` deployment.
 */

import { readFileSync } from 'node:fs';
import { KnotgraftClient } from '@a0n/gnosis/knotgraft-client';

interface Args {
  file?: string;
  stdin: boolean;
  baseUrl: string;
  token: string;
  laneCount: number;
  emitSql: boolean;
  json: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = {
    stdin: false,
    baseUrl: process.env['EDGEWORK_BASE_URL'] ?? 'https://edgework.ai',
    token: process.env['EDGEWORK_API_TOKEN'] ?? '',
    laneCount: 16,
    emitSql: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--file':
      case '-f':
        args.file = argv[++i];
        break;
      case '--stdin':
        args.stdin = true;
        break;
      case '--base-url':
        args.baseUrl = argv[++i] ?? args.baseUrl;
        break;
      case '--token':
        args.token = argv[++i] ?? args.token;
        break;
      case '--k':
      case '--lane-count':
        args.laneCount = Number(argv[++i]) || 16;
        break;
      case '--emit-sql':
        args.emitSql = true;
        break;
      case '--json':
        args.json = true;
        break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
    }
  }
  return args;
}

function printHelp(): void {
  console.log(`Usage: edgework knotgraft:ingest [options]

Options:
  -f, --file <path>     Read bytes from file (or use --stdin)
      --stdin           Read bytes from stdin
      --base-url <url>  Edgework deployment (default: https://edgework.ai)
      --token <token>   Bearer token (default: $EDGEWORK_API_TOKEN)
      --k <n>           Lane count 1..16 (default: 16)
      --emit-sql        Include portable SQL for DuckDB / D1 / sqlite-wasm
      --json            Emit full response as JSON
  -h, --help            Show this message

Environment:
  EDGEWORK_BASE_URL     (overrides --base-url default)
  EDGEWORK_API_TOKEN    (overrides --token default)

Formal anchor: ForkRaceFoldTheorems/PrismaticRefraction.lean
Crown theorem: THM-WIRE-TO-STORAGE-IS-SOUND
`);
}

async function readStdin(): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.token) {
    console.error('ERROR: bearer token required (set EDGEWORK_API_TOKEN or pass --token)');
    process.exit(1);
  }

  let bytes: Uint8Array;
  if (args.stdin) {
    bytes = await readStdin();
  } else if (args.file) {
    const buf = readFileSync(args.file);
    bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } else {
    console.error('ERROR: provide --file <path> or --stdin');
    process.exit(1);
  }

  const client = new KnotgraftClient({
    baseUrl: args.baseUrl,
    token: args.token,
    maxRetries: 3,
  });

  const t0 = Date.now();
  const result = await client.ingest(bytes, {
    laneCount: args.laneCount,
    emitSql: args.emitSql,
  });
  const elapsedMs = Date.now() - t0;

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const mbs = bytes.byteLength / 1024 / 1024;
  const throughput = elapsedMs === 0 ? '—' : (mbs / (elapsedMs / 1000)).toFixed(2);
  console.log(`blocks:         ${result.blocks}`);
  console.log(`totalBytes:     ${result.totalBytes}`);
  console.log(`lanesOccupied:  ${result.lanesOccupied}`);
  console.log(`laneCount:      ${result.laneCount}`);
  console.log(`tenant:         ${result.tenantHi.toString(16)}:${result.tenantLo.toString(16)}`);
  console.log(`elapsed:        ${elapsedMs} ms`);
  console.log(`throughput:     ${throughput} MB/s`);
  console.log(`rateLimit:      ${result.rateLimit.remaining}/${result.rateLimit.limitPerMinute}/min`);
  if (result.sql) {
    console.log(`sql.params:     ${result.sql.params.length} rows ready for materialization`);
  }
}

main().catch((err) => {
  console.error('ERROR:', err instanceof Error ? err.message : err);
  process.exit(1);
});
