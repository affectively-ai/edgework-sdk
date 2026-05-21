/**
 * @a0n/edgework-sdk/mcp
 *
 * MCP JSON-RPC 2.0 client that races HTTPS, WebSocket (`/.aeon/flow`), and
 * WebTransport (`/.aeon/udp`) per request and takes the first sufficient
 * response. The canonical client for talking to MCP servers built on
 * `createKnotchainMcpWorker` from `@a0n/aeon-flux-mcp-xgnosis-worker`.
 *
 * Quick start:
 *   import { AeonMcpClient } from '@a0n/edgework-sdk/mcp';
 *   const mcp = new AeonMcpClient({ origin: 'https://my-mcp.edgework.ai' });
 *   await mcp.initialize();
 *   const tools = await mcp.listTools();
 *   const result = await mcp.callTool('search_gene', { q: 'TP53' });
 */

export { AeonMcpClient } from './mcp-client';
export type {
  AeonMcpClientOpts,
  McpServerInfo,
  McpToolDefinition,
  McpToolResult,
} from './mcp-client';

export { RaceChannel } from './race-channel';
export type {
  RaceChannelOpts,
  RaceResult,
  RaceResultLeg,
} from './race-channel';

export {
  HttpsTransport,
  WsFlowTransport,
  WtFlowTransport,
} from './flow-transport';
export type { Transport, TransportKind, TransportRequestInput } from './flow-transport';

export { serializeFlowRequest, deserializeFlowResponse } from './wire';
export type { SerializedRequestInput, DeserializedResponse } from './wire';

export {
  encodeRpc,
  decodeRpc,
  unwrap,
  nextId,
} from './mcp-rpc';
export type {
  JsonRpcRequest,
  JsonRpcResponse,
  JsonRpcError,
} from './mcp-rpc';
