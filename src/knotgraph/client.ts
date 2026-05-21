/**
 * KnotgraphClient: typed wrapper around AeonMcpClient for knotgraph.
 *
 * Each method maps to one MCP `tools/call` envelope on the deployed
 * knotgraph Worker. The class does not own the underlying AeonMcpClient;
 * pass one in so the caller controls connection lifecycle and reuse.
 */

import { AeonMcpClient, type AeonMcpClientOpts } from '../mcp/index';
import type {
  AnalyzeQuery,
  AnalyzeResult,
  BksScanQuery,
  CommunityQuery,
  KnotgraphEntity,
  OutliersQuery,
  SimilarityQuery,
  TenantId,
} from './types';

export interface KnotgraphClientOpts {
  /** Pre-built MCP client. Takes precedence over `mcpOpts`. */
  mcp?: AeonMcpClient;
  /** If `mcp` not given, build one from these opts. */
  mcpOpts?: AeonMcpClientOpts;
}

/** Internal helper -- unwrap an MCP tool result envelope to JSON. */
function parseResult(result: { content?: Array<{ text?: string }> }): unknown {
  const text = result.content?.[0]?.text;
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export class KnotgraphClient {
  readonly mcp: AeonMcpClient;

  constructor(opts: KnotgraphClientOpts) {
    if (!opts.mcp && !opts.mcpOpts) {
      throw new Error('KnotgraphClient: provide either mcp or mcpOpts');
    }
    this.mcp = opts.mcp ?? new AeonMcpClient(opts.mcpOpts!);
  }

  /** Write one entity. Returns the assigned helix block id. */
  async createEntity(entity: KnotgraphEntity): Promise<unknown> {
    const result = await this.mcp.callTool('createEntity', {
      tenant_hi: entity.tenant.hi,
      tenant_lo: entity.tenant.lo,
      type_tag: entity.typeTag,
      entity_id: entity.entityId,
      fields: entity.fields,
    });
    return parseResult(result);
  }

  /** Read one entity by (tenant, type, id). */
  async getEntity(
    tenant: TenantId,
    typeTag: number,
    entityId: number
  ): Promise<unknown> {
    const result = await this.mcp.callTool('getEntity', {
      tenant_hi: tenant.hi,
      tenant_lo: tenant.lo,
      type_tag: typeTag,
      entity_id: entityId,
    });
    return parseResult(result);
  }

  /** ANN-style nearest neighbours by Bks invariant vector. */
  async scanByBks(query: BksScanQuery): Promise<unknown> {
    const result = await this.mcp.callTool('scanByBks', {
      tenant_hi: query.tenant.hi,
      tenant_lo: query.tenant.lo,
      type_tag: query.typeTag,
      bks: query.bks,
      k: query.k,
    });
    return parseResult(result);
  }

  /** Bulk write. Order-preserving; returns one result per row. */
  async ingestBatch(entities: KnotgraphEntity[]): Promise<unknown> {
    const result = await this.mcp.callTool('ingestBatch', {
      entities: entities.map((e) => ({
        tenant_hi: e.tenant.hi,
        tenant_lo: e.tenant.lo,
        type_tag: e.typeTag,
        entity_id: e.entityId,
        fields: e.fields,
      })),
    });
    return parseResult(result);
  }

  /** Stream changes from a (tenant, type) helix tail. */
  async tail(tenant: TenantId, typeTag: number, sinceClock = 0): Promise<unknown> {
    const result = await this.mcp.callTool('tail', {
      tenant_hi: tenant.hi,
      tenant_lo: tenant.lo,
      type_tag: typeTag,
      since_clock: sinceClock,
    });
    return parseResult(result);
  }

  /** Run a graph metric (PageRank, betweenness, Tukey fences, ...). */
  async analyze(query: AnalyzeQuery): Promise<AnalyzeResult> {
    const result = await this.mcp.callTool('analyze', {
      tenant_hi: query.tenant.hi,
      tenant_lo: query.tenant.lo,
      type_tag: query.typeTag,
      metric: query.metric,
      params: query.params ?? {},
    });
    return parseResult(result) as AnalyzeResult;
  }

  /** Tukey-fence (or other method) outlier detection over a metric. */
  async outliers(query: OutliersQuery): Promise<unknown> {
    const result = await this.mcp.callTool('outliers', {
      tenant_hi: query.tenant.hi,
      tenant_lo: query.tenant.lo,
      type_tag: query.typeTag,
      metric: query.metric,
      method: query.method ?? 'tukey-fence',
    });
    return parseResult(result);
  }

  /** Community detection (Louvain by default). */
  async community(query: CommunityQuery): Promise<unknown> {
    const result = await this.mcp.callTool('community', {
      tenant_hi: query.tenant.hi,
      tenant_lo: query.tenant.lo,
      type_tag: query.typeTag,
      algorithm: query.algorithm ?? 'louvain',
    });
    return parseResult(result);
  }

  /** kNN similarity from a seed entity. */
  async similarity(query: SimilarityQuery): Promise<unknown> {
    const result = await this.mcp.callTool('similarity', {
      tenant_hi: query.tenant.hi,
      tenant_lo: query.tenant.lo,
      type_tag: query.typeTag,
      entity_id: query.entityId,
      k: query.k ?? 10,
    });
    return parseResult(result);
  }

  async close(): Promise<void> {
    await this.mcp.close();
  }
}
