import { describe, expect, it } from 'vitest';
import { KnotgraphClient } from '../index';
import type { AeonMcpClient } from '../../mcp/index';

// Minimal stub of AeonMcpClient: we only need callTool / close.
function stubMcp() {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const mcp = {
    calls,
    async callTool(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return { content: [{ text: JSON.stringify({ ok: true, name }) }] };
    },
    async close() {},
  };
  return mcp;
}

describe('KnotgraphClient', () => {
  it('createEntity routes to the createEntity tool with flattened args', async () => {
    const mcp = stubMcp();
    const kg = new KnotgraphClient({ mcp: mcp as unknown as AeonMcpClient });
    const out = await kg.createEntity({
      tenant: { hi: 1, lo: 2 },
      typeTag: 42,
      entityId: 7,
      fields: [1, 2, 3],
    });
    expect(mcp.calls).toEqual([
      {
        name: 'createEntity',
        args: {
          tenant_hi: 1,
          tenant_lo: 2,
          type_tag: 42,
          entity_id: 7,
          fields: [1, 2, 3],
        },
      },
    ]);
    expect(out).toEqual({ ok: true, name: 'createEntity' });
  });

  it('analyze passes metric + params and parses the JSON envelope', async () => {
    const mcp = stubMcp();
    const kg = new KnotgraphClient({ mcp: mcp as unknown as AeonMcpClient });
    const result = await kg.analyze({
      tenant: { hi: 1, lo: 2 },
      typeTag: 1,
      metric: 'pageRank',
      params: { damping: 0.85 },
    });
    expect(mcp.calls[0]!.name).toBe('analyze');
    expect(mcp.calls[0]!.args.metric).toBe('pageRank');
    expect(mcp.calls[0]!.args.params).toEqual({ damping: 0.85 });
    expect(result).toEqual({ ok: true, name: 'analyze' });
  });

  it('outliers defaults to tukey-fence', async () => {
    const mcp = stubMcp();
    const kg = new KnotgraphClient({ mcp: mcp as unknown as AeonMcpClient });
    await kg.outliers({
      tenant: { hi: 1, lo: 2 },
      typeTag: 1,
      metric: 'degree',
    });
    expect(mcp.calls[0]!.args.method).toBe('tukey-fence');
  });

  it('throws when neither mcp nor mcpOpts is provided', () => {
    expect(() => new KnotgraphClient({})).toThrow(/provide either/);
  });
});
