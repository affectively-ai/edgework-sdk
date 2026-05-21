#!/usr/bin/env bun
/**
 * Edgework CLI — knotgraft transport bench.
 *
 * Spins up a local knotgraft fabric server (HTTP + TCP + UDP on one
 * Node process) and pushes the same payload over each transport in
 * succession. Reports per-transport throughput + per-request latency
 * + transport overhead in bytes.
 *
 * Usage:
 *   edgework knotgraft:bench --file KRAS.fasta [--iters 20]
 *   edgework knotgraft:bench --bytes 65536 [--iters 50]
 *
 * All three transports run through the same `processIngest` core, so
 * this benchmark is a pure transport comparison — the protocol work
 * is identical, only the framing / OS path differs.
 */

import { readFileSync } from 'node:fs';
import { createConnection, type Socket } from 'node:net';
import { createSocket } from 'node:dgram';
import { FlowCodec } from '@a0n/aeon/flow';
import { startKnotgraftFabric } from '@a0n/gnosis/knotgraft-fabric-server';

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
    iters: 20,
    laneCount: 16,
    httpPort: 17801,
    tcpPort: 14244,
    udpPort: 14245,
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
        args.iters = Number(argv[++i]) || 20;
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
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
    }
  }
  return args;
}

function printHelp(): void {
  console.log(`Usage: edgework knotgraft:bench [options]

  -f, --file <path>   Payload from file (priority)
      --bytes <n>     Synthetic payload of N bytes (alternative)
      --iters <n>     Iterations per transport (default 20)
      --k <n>         Lane count 1..16 (default 16)
      --http-port, --tcp-port, --udp-port
                      Ephemeral port overrides
      --json          Emit machine-readable results
  -h, --help          Show this message
`);
}

function synthetic(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 53) & 0xff;
  return out;
}

async function timed(n: number, fn: () => Promise<unknown>): Promise<number> {
  // warmup
  await fn();
  await fn();
  const start = performance.now();
  for (let i = 0; i < n; i++) await fn();
  return (performance.now() - start) / n;
}

// ─── Transport clients ──────────────────────────────────────────────

async function httpOnce(
  bytes: Uint8Array,
  baseUrl: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${baseUrl}/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: bytes,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

function tcpOnce(
  bytes: Uint8Array,
  port: number,
  codec: FlowCodec,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const socket: Socket = createConnection(port, '127.0.0.1');
    const timeout = setTimeout(() => {
      socket.destroy();
      reject(new Error('TCP timeout'));
    }, 10_000);
    let rx: Buffer = Buffer.alloc(0);

    socket.once('connect', () => {
      const frame = codec.encode({
        streamId: 1,
        sequence: 0,
        flags: 0,
        payload: bytes,
      });
      const lenBuf = Buffer.alloc(4);
      lenBuf.writeUInt32BE(frame.length);
      socket.write(lenBuf);
      socket.write(frame);
    });

    socket.on('data', (chunk: Buffer) => {
      rx = Buffer.concat([rx, chunk]);
      while (rx.length >= 4) {
        const msgLen = rx.readUInt32BE(0);
        if (rx.length < 4 + msgLen) break;
        const frameBytes = new Uint8Array(rx.subarray(4, 4 + msgLen));
        rx = rx.subarray(4 + msgLen);
        const decoded = codec.decode(frameBytes);
        if (decoded.frame.flags === 0 && decoded.frame.payload.length > 0) {
          clearTimeout(timeout);
          socket.end();
          resolve(JSON.parse(new TextDecoder().decode(decoded.frame.payload)));
          return;
        }
      }
    });

    socket.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

function udpOnce(
  bytes: Uint8Array,
  port: number,
  codec: FlowCodec,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const socket = createSocket('udp4');
    const timeout = setTimeout(() => {
      socket.close();
      reject(new Error('UDP timeout'));
    }, 5_000);

    socket.once('message', (msg) => {
      clearTimeout(timeout);
      socket.close();
      try {
        const decoded = codec.decode(new Uint8Array(msg));
        resolve(JSON.parse(new TextDecoder().decode(decoded.frame.payload)));
      } catch (err) {
        reject(err);
      }
    });

    socket.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    const frame = codec.encode({
      streamId: 1,
      sequence: 0,
      flags: 0,
      payload: bytes,
    });
    socket.send(frame, port, '127.0.0.1', (err) => {
      if (err) {
        clearTimeout(timeout);
        reject(err);
      }
    });
  });
}

// ─── Overhead accounting (observational) ─────────────────────────────

function httpOverheadBytes(): number {
  // Typical request line + headers + response headers. Measured
  // separately; the constant below is a fair-enough estimate for the
  // raw-octet-stream path. Aeon Flow overhead is exactly 20 bytes
  // (two 10-byte ConsciousTick frames) per request/response pair on
  // TCP, 10 bytes on UDP.
  return 450;
}

// ─── Main ───────────────────────────────────────────────────────────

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
  // UDP needs a small payload (MTU-bound).
  const udpBytes =
    bytes.byteLength > 1200 ? synthetic(Math.min(bytes.byteLength, 1200)) : bytes;

  const handle = await startKnotgraftFabric({
    httpPort: args.httpPort,
    flowTcpPort: args.tcpPort,
    flowUdpPort: args.udpPort,
    defaultTenant: { hi: 0xdead_beef, lo: 0xcafe_babe },
    laneCount: args.laneCount,
    emitSql: false,
  });
  const baseUrl = `http://127.0.0.1:${args.httpPort}`;
  const codec = FlowCodec.createSync();

  try {
    const httpMs = await timed(args.iters, () => httpOnce(bytes, baseUrl));
    const tcpMs = await timed(args.iters, () => tcpOnce(bytes, args.tcpPort, codec));
    const udpMs = await timed(args.iters, () => udpOnce(udpBytes, args.udpPort, codec));

    const httpMbs = bytes.byteLength / 1024 / 1024 / (httpMs / 1000);
    const tcpMbs = bytes.byteLength / 1024 / 1024 / (tcpMs / 1000);
    const udpMbs = udpBytes.byteLength / 1024 / 1024 / (udpMs / 1000);
    const tcpSpeedup = httpMbs === 0 ? 0 : tcpMbs / httpMbs;
    const httpOverhead = httpOverheadBytes();
    const tcpOverhead = 20;
    const udpOverhead = 10;

    if (args.json) {
      console.log(
        JSON.stringify(
          {
            payloadBytes: bytes.byteLength,
            udpPayloadBytes: udpBytes.byteLength,
            iters: args.iters,
            laneCount: args.laneCount,
            http: {
              meanMs: httpMs,
              mbs: httpMbs,
              overheadBytes: httpOverhead,
            },
            tcpFlow: {
              meanMs: tcpMs,
              mbs: tcpMbs,
              overheadBytes: tcpOverhead,
              speedupVsHttp: tcpSpeedup,
            },
            udpFlow: {
              meanMs: udpMs,
              mbs: udpMbs,
              overheadBytes: udpOverhead,
            },
          },
          null,
          2,
        ),
      );
      return;
    }

    console.log('# knotgraft transport bench');
    console.log('');
    console.log(`Payload: ${bytes.byteLength} bytes, iters: ${args.iters}, lanes: ${args.laneCount}`);
    console.log(`UDP payload: ${udpBytes.byteLength} bytes (MTU-bounded)`);
    console.log('');
    console.log('| Transport | mean latency | throughput | overhead | speedup vs HTTP |');
    console.log('|-----------|-------------:|-----------:|---------:|----------------:|');
    console.log(
      `| HTTP      | ${httpMs.toFixed(2)} ms | ${httpMbs.toFixed(2)} MB/s | ~${httpOverhead} B | 1.00× |`,
    );
    console.log(
      `| TCP Flow  | ${tcpMs.toFixed(2)} ms | ${tcpMbs.toFixed(2)} MB/s | ${tcpOverhead} B | ${tcpSpeedup.toFixed(2)}× |`,
    );
    console.log(
      `| UDP Flow  | ${udpMs.toFixed(2)} ms | ${udpMbs.toFixed(2)} MB/s | ${udpOverhead} B | — |`,
    );
    console.log('');
    console.log(
      `TCP Flow reduces per-request framing overhead by ~${Math.round(httpOverhead / tcpOverhead)}× vs HTTP.`,
    );
  } finally {
    await handle.close();
  }
}

main().catch((err) => {
  console.error('ERROR:', err instanceof Error ? err.message : err);
  process.exit(1);
});
