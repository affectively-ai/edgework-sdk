/**
 * MCP JSON-RPC 2.0 envelope helpers.
 *
 * Mirrors the contract at
 * `shared-utils/src/mcp/create-mcp-worker.ts:34-313`.
 */

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export interface JsonRpcRequest<P = unknown> {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params?: P;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse<T = unknown> {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: T;
  error?: JsonRpcError;
}

let nextIdCounter = 1;
export function nextId(): number {
  return nextIdCounter++;
}

export function encodeRpc<P>(req: JsonRpcRequest<P>): Uint8Array {
  return enc.encode(JSON.stringify(req));
}

export function decodeRpc<T>(buf: Uint8Array): JsonRpcResponse<T> {
  const text = dec.decode(buf);
  return JSON.parse(text) as JsonRpcResponse<T>;
}

/** Throw if the JSON-RPC envelope contains an `error` field. */
export function unwrap<T>(res: JsonRpcResponse<T>): T {
  if (res.error) {
    const err = new Error(`MCP error ${res.error.code}: ${res.error.message}`);
    (err as Error & { code?: number; data?: unknown }).code = res.error.code;
    (err as Error & { code?: number; data?: unknown }).data = res.error.data;
    throw err;
  }
  if (res.result === undefined) {
    throw new Error('MCP response has neither result nor error');
  }
  return res.result;
}
