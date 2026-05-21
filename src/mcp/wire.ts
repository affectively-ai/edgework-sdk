/**
 * Aeon Flow wire format — client side.
 *
 * Mirrors the (de)serializers in
 * `open-source/aeon-flux/packages/runtime/src/aeon-sensing.ts:1370-1463`,
 * but flipped: clients SERIALIZE requests and DESERIALIZE responses, while
 * the server runtime does the opposite.
 *
 * Request payload layout (TLV):
 *   [method_len:u8][method][url_len:u16][url]
 *   [headers_json_len:u32][headers_json][body...]
 *
 * Response payload layout:
 *   [status:u16][headers_json_len:u32][headers_json][body...]
 */

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export interface SerializedRequestInput {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: Uint8Array;
}

/** Encode an HTTP-shaped request into a flow frame payload. */
export function serializeFlowRequest(req: SerializedRequestInput): Uint8Array {
  const methodBytes = enc.encode(req.method);
  const urlBytes = enc.encode(req.url);
  const headersJson = enc.encode(JSON.stringify(req.headers ?? {}));
  const body = req.body ?? new Uint8Array(0);

  if (methodBytes.length > 255) {
    throw new Error(`mcp/wire: method too long (${methodBytes.length} > 255)`);
  }
  if (urlBytes.length > 65535) {
    throw new Error(`mcp/wire: url too long (${urlBytes.length} > 65535)`);
  }

  const total =
    1 + methodBytes.length +
    2 + urlBytes.length +
    4 + headersJson.length +
    body.length;

  const buf = new Uint8Array(total);
  const view = new DataView(buf.buffer);
  let offset = 0;

  view.setUint8(offset, methodBytes.length);
  offset += 1;
  buf.set(methodBytes, offset);
  offset += methodBytes.length;

  view.setUint16(offset, urlBytes.length);
  offset += 2;
  buf.set(urlBytes, offset);
  offset += urlBytes.length;

  view.setUint32(offset, headersJson.length);
  offset += 4;
  buf.set(headersJson, offset);
  offset += headersJson.length;

  buf.set(body, offset);

  return buf;
}

export interface DeserializedResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

/** Decode a flow frame payload into an HTTP-shaped response. */
export function deserializeFlowResponse(payload: Uint8Array): DeserializedResponse {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  let offset = 0;

  const status = view.getUint16(offset);
  offset += 2;

  const headersLen = view.getUint32(offset);
  offset += 4;
  const headersJson = dec.decode(payload.subarray(offset, offset + headersLen));
  offset += headersLen;
  const headers = JSON.parse(headersJson) as Record<string, string>;

  const body = payload.subarray(offset);

  return { status, headers, body };
}
