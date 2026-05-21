/**
 * RaceChannel — fork/race/fold across HTTPS, WebSocket-flow, and WebTransport.
 *
 * Per Fork/Race/Fold theory (open-source/aeon/FORMAL_LEDGER.md and the
 * Lean surfaces under gnosis/lean/.../ForkRaceFoldTheorems/), diversity
 * beats selection: we run all available legs concurrently and accept the
 * first sufficient result. Sequentialism still helps at the margins, so
 * HTTPS launches first with no delay, WebSocket second with a small head
 * start delay, WebTransport third. Losers are aborted and their bytes
 * vent.
 */

import {
  HttpsTransport,
  WsFlowTransport,
  WtFlowTransport,
  type Transport,
  type TransportKind,
  type TransportRequestInput,
} from './flow-transport';
import type { DeserializedResponse } from './wire';

export interface RaceChannelOpts {
  origin: string;
  /** Subset to race. Default: every available transport in the runtime. */
  transports?: TransportKind[];
  /** Head-start delay (ms) before launching the WebSocket leg. */
  wsDelay?: number;
  /** Head-start delay (ms) before launching the WebTransport leg. */
  udpDelay?: number;
  /** Optional observer fired after every round-trip. */
  onRaceResult?: (info: RaceResult) => void;
}

export interface RaceResultLeg {
  kind: TransportKind;
  status: 'won' | 'lost' | 'errored' | 'skipped';
  durationMs: number;
  error?: string;
}

export interface RaceResult {
  winner: TransportKind | null;
  legs: RaceResultLeg[];
  totalMs: number;
}

const DEFAULTS = {
  wsDelay: 5,
  udpDelay: 10,
} as const;

export class RaceChannel {
  private opts: Required<Pick<RaceChannelOpts, 'origin'>> & RaceChannelOpts;
  private transports: Transport[] = [];

  constructor(opts: RaceChannelOpts) {
    this.opts = { ...opts };
    const requested = new Set<TransportKind>(
      opts.transports ?? ['http', 'ws', 'udp']
    );
    const candidates: Transport[] = [];
    if (requested.has('http')) candidates.push(new HttpsTransport());
    if (requested.has('ws')) candidates.push(new WsFlowTransport(opts.origin));
    if (requested.has('udp')) candidates.push(new WtFlowTransport(opts.origin));
    this.transports = candidates.filter((t) => t.available());
  }

  /** Available transport kinds in launch order (TCP first → WS → UDP). */
  legs(): TransportKind[] {
    return this.transports.map((t) => t.kind);
  }

  async requestMcp(
    body: Uint8Array,
    common: { url: string; auth?: string; sessionId?: string }
  ): Promise<DeserializedResponse> {
    if (this.transports.length === 0) {
      throw new Error('RaceChannel: no transports available in this runtime');
    }

    const wsDelay = this.opts.wsDelay ?? DEFAULTS.wsDelay;
    const udpDelay = this.opts.udpDelay ?? DEFAULTS.udpDelay;
    const startedAt = Date.now();
    const ac = new AbortController();
    const legs: RaceResultLeg[] = [];

    const launch = (transport: Transport, delay: number): Promise<{
      kind: TransportKind;
      response: DeserializedResponse;
    }> => {
      return new Promise((resolve, reject) => {
        const start = Date.now();
        const fire = async () => {
          if (ac.signal.aborted) {
            legs.push({
              kind: transport.kind,
              status: 'skipped',
              durationMs: Date.now() - start,
            });
            return reject(new DOMException('aborted', 'AbortError'));
          }
          const input: TransportRequestInput = {
            url: common.url,
            body,
            signal: ac.signal,
            ...(common.auth !== undefined ? { auth: common.auth } : {}),
            ...(common.sessionId !== undefined
              ? { sessionId: common.sessionId }
              : {}),
          };
          try {
            const response = await transport.request(input);
            resolve({ kind: transport.kind, response });
          } catch (err) {
            legs.push({
              kind: transport.kind,
              status: ac.signal.aborted ? 'lost' : 'errored',
              durationMs: Date.now() - start,
              error: (err as Error).message,
            });
            reject(err as Error);
          }
        };
        if (delay > 0) {
          setTimeout(fire, delay);
        } else {
          fire();
        }
      });
    };

    const delayFor = (kind: TransportKind): number =>
      kind === 'http' ? 0 : kind === 'ws' ? wsDelay : udpDelay;

    const pending = this.transports.map((t) => launch(t, delayFor(t.kind)));

    let winner: { kind: TransportKind; response: DeserializedResponse } | null =
      null;
    let lastError: Error | null = null;
    let resolved = 0;

    await new Promise<void>((settle) => {
      pending.forEach((p, idx) => {
        p.then((result) => {
          resolved++;
          if (!winner) {
            winner = result;
            ac.abort();
            const start = startedAt + delayFor(this.transports[idx]!.kind);
            legs.push({
              kind: result.kind,
              status: 'won',
              durationMs: Date.now() - start,
            });
            settle();
          }
        }).catch((err) => {
          resolved++;
          lastError = err as Error;
          if (resolved === pending.length && !winner) settle();
        });
      });
    });

    const totalMs = Date.now() - startedAt;
    if (!winner) {
      this.opts.onRaceResult?.({ winner: null, legs, totalMs });
      throw lastError ?? new Error('RaceChannel: all transports failed');
    }
    this.opts.onRaceResult?.({
      winner: (winner as { kind: TransportKind }).kind,
      legs,
      totalMs,
    });
    return (winner as { response: DeserializedResponse }).response;
  }

  async close(): Promise<void> {
    await Promise.all(this.transports.map((t) => t.close()));
  }
}
