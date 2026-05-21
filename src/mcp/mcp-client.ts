/**
 * AeonMcpClient — typed MCP JSON-RPC 2.0 client that races HTTPS, WebSocket
 * (`/.aeon/flow`) and WebTransport (`/.aeon/udp`) per request and takes the
 * first sufficient response.
 *
 * Drop-in replacement for an HTTP-only `fetch('/mcp', POST)` client.
 */

import {
  RaceChannel,
  type RaceChannelOpts,
  type RaceResult,
} from './race-channel';
import {
  encodeRpc,
  decodeRpc,
  nextId,
  unwrap,
  type JsonRpcRequest,
} from './mcp-rpc';
import type { TransportKind } from './flow-transport';

export interface AeonMcpClientOpts {
  /** Origin URL of the MCP server, e.g. https://my-mcp.edgework.ai */
  origin: string;
  /** Optional bearer token. */
  auth?: string;
  /** Subset of transports to race. Default: all available. */
  transports?: TransportKind[];
  /** Head-start delay (ms) before launching the WebSocket leg. Default 5. */
  wsDelay?: number;
  /** Head-start delay (ms) before launching the WebTransport leg. Default 10. */
  udpDelay?: number;
  /** Path to the MCP endpoint on the server. Default `/mcp`. */
  path?: string;
  /** Observability hook fired after every round-trip. */
  onRaceResult?: (info: RaceResult) => void;
}

export interface McpServerInfo {
  protocolVersion: string;
  serverInfo: { name: string; version: string };
  capabilities: unknown;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: unknown;
  metadata?: unknown;
}

export interface McpToolResult {
  content: Array<{ type: string; text: string }>;
  isError?: boolean;
}

export class AeonMcpClient {
  private channel: RaceChannel;
  private url: string;
  private auth: string | undefined;
  private sessionId: string | undefined;

  constructor(opts: AeonMcpClientOpts) {
    const path = opts.path ?? '/mcp';
    this.url = opts.origin.replace(/\/+$/, '') + path;
    this.auth = opts.auth;
    const channelOpts: RaceChannelOpts = {
      origin: opts.origin,
      ...(opts.transports !== undefined ? { transports: opts.transports } : {}),
      ...(opts.wsDelay !== undefined ? { wsDelay: opts.wsDelay } : {}),
      ...(opts.udpDelay !== undefined ? { udpDelay: opts.udpDelay } : {}),
      ...(opts.onRaceResult !== undefined
        ? { onRaceResult: opts.onRaceResult }
        : {}),
    };
    this.channel = new RaceChannel(channelOpts);
  }

  /** Transports that will race for each request, in launch order. */
  legs(): TransportKind[] {
    return this.channel.legs();
  }

  /**
   * Generic JSON-RPC call. Use this when you need a method outside the
   * typed `initialize`/`listTools`/`callTool`/`ping` surface (e.g.
   * server-specific extensions). Returns the unwrapped `result` field.
   */
  async request<T = unknown>(method: string, params?: unknown): Promise<T> {
    return this.call<T>(method, params);
  }

  private async call<T>(method: string, params?: unknown): Promise<T> {
    const req: JsonRpcRequest = {
      jsonrpc: '2.0',
      id: nextId(),
      method,
      ...(params !== undefined ? { params } : {}),
    };
    const body = encodeRpc(req);
    const res = await this.channel.requestMcp(body, {
      url: this.url,
      ...(this.auth !== undefined ? { auth: this.auth } : {}),
      ...(this.sessionId !== undefined ? { sessionId: this.sessionId } : {}),
    });

    // Capture session id from initialize.
    const sid = res.headers['mcp-session-id'];
    if (sid && !this.sessionId) this.sessionId = sid;

    if (res.status >= 400) {
      throw new Error(`MCP HTTP ${res.status}`);
    }
    const decoded = decodeRpc<T>(res.body);
    return unwrap(decoded);
  }

  initialize(): Promise<McpServerInfo> {
    return this.call<McpServerInfo>('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: '@a0n/edgework-sdk', version: '1.0.0' },
    });
  }

  async listTools(): Promise<McpToolDefinition[]> {
    const result = await this.call<{ tools: McpToolDefinition[] }>(
      'tools/list'
    );
    return result.tools;
  }

  callTool(
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<McpToolResult> {
    return this.call<McpToolResult>('tools/call', { name, arguments: args });
  }

  ping(): Promise<{ ok: true }> {
    return this.call<{ ok: true }>('ping');
  }

  async close(): Promise<void> {
    await this.channel.close();
  }
}
