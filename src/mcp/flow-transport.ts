/**
 * Three transports for the MCP-over-aeon race:
 *
 *   HttpsTransport       — vanilla `fetch('/mcp', POST, body)`. Always available.
 *   WsFlowTransport      — `WebSocket('/.aeon/flow')` carrying flow frames.
 *   WtFlowTransport      — `WebTransport('/.aeon/udp')` carrying flow frames.
 *
 * Each implements the same `Transport` interface so the race coordinator
 * (race-channel.ts) can dispatch a request through all three concurrently
 * and take the first sufficient response. The wire payload inside every
 * flow frame is the same TLV defined in `wire.ts`.
 */

import { FlowCodec, FIN } from '@a0n/aeon/flow';
import type { FlowFrame } from '@a0n/aeon/flow';
import { serializeFlowRequest, deserializeFlowResponse } from './wire';
import type { DeserializedResponse } from './wire';

// ───────────────────────────────────────────────────────────────────────────
// Common interface
// ───────────────────────────────────────────────────────────────────────────

export type TransportKind = 'http' | 'ws' | 'udp';

export interface TransportRequestInput {
  /** Absolute MCP endpoint URL, e.g. https://host/mcp */
  url: string;
  /** JSON-RPC body (already encoded). */
  body: Uint8Array;
  /** Optional auth bearer token. */
  auth?: string;
  /** Optional MCP session id (set after initialize). */
  sessionId?: string;
  /** Aborts the in-flight request when fired. */
  signal: AbortSignal;
}

export interface Transport {
  readonly kind: TransportKind;
  /** True iff this transport can run in the current runtime. */
  available(): boolean;
  /** Dispatch one MCP request and return the parsed HTTP-shaped response. */
  request(input: TransportRequestInput): Promise<DeserializedResponse>;
  /** Tear down any persistent connection. */
  close(): Promise<void>;
}

// ───────────────────────────────────────────────────────────────────────────
// HTTPS — the dependable leg, runs first with no head-start delay.
// ───────────────────────────────────────────────────────────────────────────

export class HttpsTransport implements Transport {
  readonly kind: TransportKind = 'http';

  available(): boolean {
    return typeof fetch === 'function';
  }

  async request(input: TransportRequestInput): Promise<DeserializedResponse> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
    };
    if (input.auth) headers.authorization = `Bearer ${input.auth}`;
    if (input.sessionId) headers['mcp-session-id'] = input.sessionId;

    const res = await fetch(input.url, {
      method: 'POST',
      headers,
      body: input.body as BodyInit,
      signal: input.signal,
    });
    const buf = new Uint8Array(await res.arrayBuffer());
    const responseHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      responseHeaders[k] = v;
    });
    return { status: res.status, headers: responseHeaders, body: buf };
  }

  async close(): Promise<void> {
    /* stateless */
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Flow framing helper — used by both WS and WT legs.
//
// The single-shot RPC pattern: open a fresh streamId, encode one FlowFrame
// with FIN set, send it, await one inbound frame, decode payload as a flow
// response. We do NOT use AeonFlowProtocol's stream manager — for one-shot
// MCP calls a per-request streamId is sufficient and the codec is enough.
// ───────────────────────────────────────────────────────────────────────────

interface BinaryDuplex {
  send(bytes: Uint8Array): void | Promise<void>;
  /** Register one-shot receiver for the next inbound frame on the given streamId. */
  onFrame(streamId: number, handler: (frame: FlowFrame) => void): () => void;
  close(): Promise<void>;
}

let nextStreamId = 2; // even ids are client-initiated per Aeon spec
function allocateStreamId(): number {
  // Wrap at 65534 to keep the u16 range; skip 0 (reserved).
  const id = nextStreamId;
  nextStreamId = nextStreamId >= 65534 ? 2 : nextStreamId + 2;
  return id;
}

async function flowRoundTrip(
  duplex: BinaryDuplex,
  codec: FlowCodec,
  input: TransportRequestInput,
  endpointUrlForFlow: string
): Promise<DeserializedResponse> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json',
  };
  if (input.auth) headers.authorization = `Bearer ${input.auth}`;
  if (input.sessionId) headers['mcp-session-id'] = input.sessionId;

  const payload = serializeFlowRequest({
    method: 'POST',
    url: endpointUrlForFlow,
    headers,
    body: input.body,
  });

  const streamId = allocateStreamId();
  const frame: FlowFrame = {
    streamId,
    sequence: 0,
    flags: FIN,
    payload,
  };

  return new Promise<DeserializedResponse>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException('aborted', 'AbortError'));
    };
    const unsubscribe = duplex.onFrame(streamId, (incoming) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        resolve(deserializeFlowResponse(incoming.payload));
      } catch (err) {
        reject(err as Error);
      }
    });
    const cleanup = () => {
      unsubscribe();
      input.signal.removeEventListener('abort', onAbort);
    };
    input.signal.addEventListener('abort', onAbort);

    Promise.resolve(duplex.send(codec.encode(frame))).catch((err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err as Error);
    });
  });
}

// ───────────────────────────────────────────────────────────────────────────
// WebSocket flow leg
// ───────────────────────────────────────────────────────────────────────────

export class WsFlowTransport implements Transport {
  readonly kind: TransportKind = 'ws';
  private duplex: WsDuplex | null = null;
  private codec: FlowCodec = FlowCodec.createSync();
  private origin: string;

  constructor(origin: string) {
    this.origin = origin;
  }

  available(): boolean {
    return typeof WebSocket !== 'undefined';
  }

  private async ensureOpen(signal: AbortSignal): Promise<WsDuplex> {
    if (this.duplex && this.duplex.isOpen) return this.duplex;
    const wsUrl =
      this.origin.replace(/^http/i, 'ws').replace(/\/+$/, '') + '/.aeon/flow';
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    const duplex = new WsDuplex(ws);
    await duplex.waitOpen(signal);
    this.duplex = duplex;
    return duplex;
  }

  async request(input: TransportRequestInput): Promise<DeserializedResponse> {
    const duplex = await this.ensureOpen(input.signal);
    return flowRoundTrip(duplex, this.codec, input, input.url);
  }

  async close(): Promise<void> {
    await this.duplex?.close();
    this.duplex = null;
  }
}

class WsDuplex implements BinaryDuplex {
  private codec = FlowCodec.createSync();
  private listeners = new Map<number, (frame: FlowFrame) => void>();
  private buffered: Uint8Array = new Uint8Array(0);
  isOpen = false;

  constructor(private ws: WebSocket) {
    ws.addEventListener('message', this.onMessage);
    ws.addEventListener('open', () => {
      this.isOpen = true;
    });
    ws.addEventListener('close', () => {
      this.isOpen = false;
    });
  }

  async waitOpen(signal: AbortSignal): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.isOpen = true;
      return;
    }
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        cleanup();
        reject(new DOMException('aborted', 'AbortError'));
      };
      const onOpen = () => {
        cleanup();
        this.isOpen = true;
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('WebSocket flow connection failed'));
      };
      const cleanup = () => {
        this.ws.removeEventListener('open', onOpen);
        this.ws.removeEventListener('error', onError);
        signal.removeEventListener('abort', onAbort);
      };
      this.ws.addEventListener('open', onOpen);
      this.ws.addEventListener('error', onError);
      signal.addEventListener('abort', onAbort);
    });
  }

  send(bytes: Uint8Array): void {
    this.ws.send(bytes);
  }

  onFrame(streamId: number, handler: (frame: FlowFrame) => void): () => void {
    this.listeners.set(streamId, handler);
    return () => {
      this.listeners.delete(streamId);
    };
  }

  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.close(1000, 'mcp-client closed');
    }
  }

  private onMessage = (event: MessageEvent): void => {
    if (!(event.data instanceof ArrayBuffer)) return;
    const chunk = new Uint8Array(event.data);

    // Append to buffer and decode any complete frames.
    const combined = new Uint8Array(this.buffered.length + chunk.length);
    combined.set(this.buffered);
    combined.set(chunk, this.buffered.length);
    this.buffered = combined;

    while (this.buffered.length >= 10) {
      // Header layout: streamId(2) seq(4) flags(1) length(3)
      const length =
        (this.buffered[7]! << 16) |
        (this.buffered[8]! << 8) |
        this.buffered[9]!;
      const total = 10 + length;
      if (this.buffered.length < total) break;
      const frameBytes = this.buffered.subarray(0, total);
      this.buffered = this.buffered.subarray(total);
      try {
        const { frame } = this.codec.decode(frameBytes);
        const handler = this.listeners.get(frame.streamId);
        if (handler) handler(frame);
      } catch {
        // Drop malformed frame; keep draining.
      }
    }
  };
}

// ───────────────────────────────────────────────────────────────────────────
// WebTransport (UDP) leg
// ───────────────────────────────────────────────────────────────────────────

interface WebTransportLike {
  ready: Promise<void>;
  closed: Promise<void>;
  createBidirectionalStream(): Promise<{
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
  }>;
  close(info?: { closeCode?: number; reason?: string }): void;
}

declare const WebTransport: {
  new (url: string, opts?: unknown): WebTransportLike;
} | undefined;

export class WtFlowTransport implements Transport {
  readonly kind: TransportKind = 'udp';
  private wt: WebTransportLike | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private codec = FlowCodec.createSync();
  private listeners = new Map<number, (frame: FlowFrame) => void>();
  private buffered: Uint8Array = new Uint8Array(0);
  private origin: string;
  private readLoopActive = false;

  constructor(origin: string) {
    this.origin = origin;
  }

  available(): boolean {
    return typeof WebTransport !== 'undefined';
  }

  private async ensureOpen(signal: AbortSignal): Promise<void> {
    if (this.wt && this.writer) return;
    if (typeof WebTransport === 'undefined') {
      throw new Error('WebTransport unavailable in this runtime');
    }
    const wtUrl = this.origin.replace(/\/+$/, '') + '/.aeon/udp';
    const wt = new WebTransport(wtUrl);
    await Promise.race([
      wt.ready,
      new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError'))
        );
      }),
    ]);
    const stream = await wt.createBidirectionalStream();
    this.wt = wt;
    this.writer = stream.writable.getWriter();
    this.startReadLoop(stream.readable);
  }

  private startReadLoop(readable: ReadableStream<Uint8Array>): void {
    if (this.readLoopActive) return;
    this.readLoopActive = true;
    const reader = readable.getReader();
    const pump = async () => {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value) continue;
          const combined = new Uint8Array(this.buffered.length + value.length);
          combined.set(this.buffered);
          combined.set(value, this.buffered.length);
          this.buffered = combined;
          while (this.buffered.length >= 10) {
            const length =
              (this.buffered[7]! << 16) |
              (this.buffered[8]! << 8) |
              this.buffered[9]!;
            const total = 10 + length;
            if (this.buffered.length < total) break;
            const frameBytes = this.buffered.subarray(0, total);
            this.buffered = this.buffered.subarray(total);
            try {
              const { frame } = this.codec.decode(frameBytes);
              const handler = this.listeners.get(frame.streamId);
              if (handler) handler(frame);
            } catch {
              /* drop */
            }
          }
        }
      } finally {
        this.readLoopActive = false;
      }
    };
    void pump();
  }

  async request(input: TransportRequestInput): Promise<DeserializedResponse> {
    await this.ensureOpen(input.signal);
    const writer = this.writer!;
    const duplex: BinaryDuplex = {
      send: (bytes) => writer.write(bytes),
      onFrame: (streamId, handler) => {
        this.listeners.set(streamId, handler);
        return () => this.listeners.delete(streamId);
      },
      close: async () => {
        /* shared */
      },
    };
    return flowRoundTrip(duplex, this.codec, input, input.url);
  }

  async close(): Promise<void> {
    try {
      await this.writer?.close();
    } catch {
      /* ignore */
    }
    try {
      this.wt?.close({ closeCode: 0, reason: 'mcp-client closed' });
    } catch {
      /* ignore */
    }
    this.wt = null;
    this.writer = null;
  }
}
