import { describe, it, expect } from 'vitest';
import { serializeFlowRequest, deserializeFlowResponse } from '../wire';
import { encodeRpc, decodeRpc, unwrap, nextId } from '../mcp-rpc';
import { AeonMcpClient } from '../mcp-client';

// Mirror the server-side decoder from
// open-source/aeon-flux/packages/runtime/src/aeon-sensing.ts:1577 so we
// can prove our serializer is wire-compatible without booting a worker.
function serverDeserializeRequest(payload: Uint8Array): {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Uint8Array;
} {
  const view = new DataView(
    payload.buffer,
    payload.byteOffset,
    payload.byteLength
  );
  const dec = new TextDecoder();
  let off = 0;
  const methodLen = view.getUint8(off);
  off += 1;
  const method = dec.decode(payload.subarray(off, off + methodLen));
  off += methodLen;
  const urlLen = view.getUint16(off);
  off += 2;
  const url = dec.decode(payload.subarray(off, off + urlLen));
  off += urlLen;
  const headersLen = view.getUint32(off);
  off += 4;
  const headers = JSON.parse(
    dec.decode(payload.subarray(off, off + headersLen))
  );
  off += headersLen;
  return { method, url, headers, body: payload.subarray(off) };
}

// Mirror the server-side encoder from aeon-sensing.ts:1622 so we can
// produce a frame our deserializer can parse.
function serverSerializeResponse(
  status: number,
  headers: Record<string, string>,
  body: Uint8Array
): Uint8Array {
  const enc = new TextEncoder();
  const headersJson = enc.encode(JSON.stringify(headers));
  const buf = new Uint8Array(2 + 4 + headersJson.length + body.length);
  const view = new DataView(buf.buffer);
  let off = 0;
  view.setUint16(off, status);
  off += 2;
  view.setUint32(off, headersJson.length);
  off += 4;
  buf.set(headersJson, off);
  off += headersJson.length;
  buf.set(body, off);
  return buf;
}

describe('mcp/wire', () => {
  it('serializeFlowRequest is decoded correctly by the server-side decoder', () => {
    const body = new TextEncoder().encode('{"jsonrpc":"2.0","id":1}');
    const buf = serializeFlowRequest({
      method: 'POST',
      url: 'https://my-mcp.edgework.ai/mcp',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ew_xxx',
      },
      body,
    });
    const round = serverDeserializeRequest(buf);
    expect(round.method).toBe('POST');
    expect(round.url).toBe('https://my-mcp.edgework.ai/mcp');
    expect(round.headers['content-type']).toBe('application/json');
    expect(round.headers.authorization).toBe('Bearer ew_xxx');
    expect(new TextDecoder().decode(round.body)).toBe(
      '{"jsonrpc":"2.0","id":1}'
    );
  });

  it('deserializeFlowResponse parses what the server-side encoder produces', () => {
    const body = new TextEncoder().encode('{"result":{"ok":true}}');
    const buf = serverSerializeResponse(
      200,
      { 'content-type': 'application/json' },
      body
    );
    const res = deserializeFlowResponse(buf);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/json');
    expect(new TextDecoder().decode(res.body)).toBe('{"result":{"ok":true}}');
  });

  it('handles empty body', () => {
    const buf = serializeFlowRequest({
      method: 'GET',
      url: 'http://x/y',
      headers: {},
    });
    const round = serverDeserializeRequest(buf);
    expect(round.method).toBe('GET');
    expect(round.body.length).toBe(0);
  });
});

describe('mcp/rpc', () => {
  it('encode/decode round trips a JSON-RPC envelope', () => {
    const req = {
      jsonrpc: '2.0' as const,
      id: nextId(),
      method: 'tools/list',
    };
    const buf = encodeRpc(req);
    const decoded = decodeRpc<{ tools: unknown[] }>(buf);
    expect(typeof decoded.id).toBe('number');
    // We can't decode arbitrary input — but we can decode our own server simulation:
    const server = encodeRpc({
      jsonrpc: '2.0',
      id: req.id,
      method: 'unused',
    });
    const back = decodeRpc(server);
    expect(back.id).toBe(req.id);
  });

  it('unwrap throws on error envelopes', () => {
    expect(() =>
      unwrap({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'no' } })
    ).toThrow(/MCP error -32601/);
  });

  it('unwrap returns result on success envelopes', () => {
    expect(unwrap({ jsonrpc: '2.0', id: 1, result: { ok: true } })).toEqual({
      ok: true,
    });
  });
});

describe('AeonMcpClient (HTTPS leg only)', () => {
  it('lists transports and forces HTTP-only when requested', () => {
    const client = new AeonMcpClient({
      origin: 'https://example.test',
      transports: ['http'],
    });
    expect(client.legs()).toEqual(['http']);
  });

  it('callTool sends a JSON-RPC tools/call envelope and unwraps the result', async () => {
    const captured: { url?: string; body?: string } = {};
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.url = String(input);
      const bodyBuf = init?.body as ArrayBuffer | Uint8Array | undefined;
      captured.body =
        bodyBuf instanceof Uint8Array
          ? new TextDecoder().decode(bodyBuf)
          : new TextDecoder().decode(new Uint8Array(bodyBuf as ArrayBuffer));
      const responseBody = new TextEncoder().encode(
        JSON.stringify({
          jsonrpc: '2.0',
          id: JSON.parse(captured.body!).id,
          result: { content: [{ type: 'text', text: 'pong' }] },
        })
      );
      return new Response(responseBody, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    try {
      const client = new AeonMcpClient({
        origin: 'https://my-mcp.test',
        transports: ['http'],
      });
      const result = await client.callTool('ping', { hello: 'world' });
      expect(captured.url).toBe('https://my-mcp.test/mcp');
      const decoded = JSON.parse(captured.body!);
      expect(decoded.method).toBe('tools/call');
      expect(decoded.params).toEqual({
        name: 'ping',
        arguments: { hello: 'world' },
      });
      expect(result.content?.[0]?.text).toBe('pong');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
