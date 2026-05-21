import { describe, it, expect } from 'vitest';
import {
  buildFederatedSchema,
  jsonSchemaToGqlType,
  namespacedFieldName,
  namespacedInputTypeName,
} from '../json-schema';
import {
  printFederatedSdl,
  federateMcpClients,
  type NamedMcpClient,
} from '../federate';
import { executeGqlAgainstMcps } from '../executor';

// Minimal AeonMcpClient stub. We only need the methods executor + federate touch.
function fakeClient(
  toolset: Array<{ name: string; description?: string; inputSchema?: unknown }>,
  calls: Array<{ name: string; args: unknown }>
) {
  return {
    legs: () => ['http' as const],
    initialize: async () => ({
      protocolVersion: '2024-11-05',
      serverInfo: { name: 'fake', version: '0' },
      capabilities: {},
    }),
    listTools: async () => toolset as never,
    callTool: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return {
        content: [{ type: 'text', text: `called ${name}` }],
      };
    },
    ping: async () => ({ ok: true as const }),
    request: async () => null,
    close: async () => undefined,
  } as never;
}

describe('mcp-gql/json-schema', () => {
  it('translates primitive JSON Schema types to GraphQL types', () => {
    expect(jsonSchemaToGqlType({ type: 'string' }, true)).toBe('String!');
    expect(jsonSchemaToGqlType({ type: 'integer' }, false)).toBe('Int');
    expect(jsonSchemaToGqlType({ type: 'number' }, true)).toBe('Float!');
    expect(jsonSchemaToGqlType({ type: 'boolean' }, true)).toBe('Boolean!');
    expect(
      jsonSchemaToGqlType({ type: 'array', items: { type: 'string' } }, false)
    ).toBe('[String!]');
    expect(jsonSchemaToGqlType({ type: 'object' }, true)).toBe('JSON!');
    expect(jsonSchemaToGqlType(undefined, true)).toBe('JSON!');
    expect(
      jsonSchemaToGqlType(
        { oneOf: [{ type: 'string' }, { type: 'integer' }] },
        true
      )
    ).toBe('JSON!');
  });

  it('namespaces field and input type names', () => {
    expect(namespacedFieldName('helix-watch', 'search_gene')).toBe(
      'helixWatch_searchGene'
    );
    expect(namespacedInputTypeName('helix-watch', 'search_gene')).toBe(
      'HelixWatch_SearchGeneInput'
    );
  });

  it('builds a GqlSchema with one input + one mutation per tool', () => {
    const schema = buildFederatedSchema([
      {
        server: 'helix-watch',
        name: 'search_gene',
        description: 'Search by gene symbol',
        inputSchema: {
          type: 'object',
          properties: { q: { type: 'string', description: 'Gene symbol' } },
          required: ['q'],
        },
      },
    ]);
    expect(schema.types.length).toBe(1);
    expect(schema.mutations.length).toBe(1);
    const input = schema.types[0]!;
    expect(input.name).toBe('SearchGeneInput');
    expect(input.fields.find((f) => f.name === 'q')?.nullable).toBe(false);
    const mut = schema.mutations[0]!;
    expect(mut.name).toBe('searchGene');
    expect(mut.args?.[0]?.name).toBe('input');
    expect(mut.args?.[0]?.type).toBe('SearchGeneInput');
  });

  it('emits an _empty placeholder for tools with no args', () => {
    const schema = buildFederatedSchema([
      {
        server: 'mcp-superserver',
        name: 'ping',
        inputSchema: { type: 'object', properties: {} },
      },
    ]);
    expect(schema.types[0]!.fields[0]!.name).toBe('_empty');
  });
});

describe('mcp-gql/federate', () => {
  it('prints SDL with scalar JSON, input types, and mutations only', () => {
    const schema = buildFederatedSchema([
      {
        server: 'helix-watch',
        name: 'search_gene',
        description: 'Find a gene',
        inputSchema: {
          type: 'object',
          properties: { q: { type: 'string' } },
          required: ['q'],
        },
      },
    ]);
    const sdl = printFederatedSdl(schema);
    expect(sdl).toContain('scalar JSON');
    expect(sdl).toContain('input SearchGeneInput {');
    expect(sdl).toContain('q: String!');
    expect(sdl).toContain('type Mutation {');
    expect(sdl).toContain('searchGene(input: SearchGeneInput): JSON!');
    // No parallel output type leak
    expect(sdl).not.toContain('type SearchGeneInput {');
  });

  it('federates tools across multiple clients in deterministic order', async () => {
    const helixCalls: Array<{ name: string; args: unknown }> = [];
    const sandyCalls: Array<{ name: string; args: unknown }> = [];
    const clients: NamedMcpClient[] = [
      {
        name: 'helix-watch',
        client: fakeClient(
          [
            {
              name: 'search_gene',
              inputSchema: {
                type: 'object',
                properties: { q: { type: 'string' } },
                required: ['q'],
              },
            },
          ],
          helixCalls
        ),
      },
      {
        name: 'aunt-sandy',
        client: fakeClient(
          [
            {
              name: 'run_report',
              inputSchema: { type: 'object', properties: {} },
            },
          ],
          sandyCalls
        ),
      },
    ];
    const fed = await federateMcpClients(clients);
    expect(fed.errors).toEqual([]);
    expect(fed.tools.map((t) => `${t.server}/${t.name}`)).toEqual([
      'aunt-sandy/run_report',
      'helix-watch/search_gene',
    ]);
    const sdl = printFederatedSdl(fed.schema);
    expect(sdl).toContain('runReport');
    expect(sdl).toContain('searchGene');
  });

  it('records per-server errors without aborting federation', async () => {
    const ok: Array<{ name: string; args: unknown }> = [];
    const goodClient = fakeClient(
      [{ name: 'ping', inputSchema: { type: 'object', properties: {} } }],
      ok
    );
    const baseBad = fakeClient([], []) as Record<string, unknown>;
    const badClient = {
      ...baseBad,
      listTools: async () => {
        throw new Error('connection refused');
      },
    } as never;
    const fed = await federateMcpClients([
      { name: 'good', client: goodClient },
      { name: 'bad', client: badClient },
    ]);
    expect(fed.errors).toHaveLength(1);
    expect(fed.errors[0]!.server).toBe('bad');
    expect(fed.errors[0]!.message).toMatch(/connection refused/);
    expect(fed.tools.map((t) => t.server)).toEqual(['good']);
  });
});

describe('mcp-gql/executor', () => {
  it('routes a mutation field to the right client.callTool with parsed args', async () => {
    const calls: Array<{ name: string; args: unknown }> = [];
    const clients: NamedMcpClient[] = [
      {
        name: 'helix-watch',
        client: fakeClient(
          [
            {
              name: 'search_gene',
              inputSchema: {
                type: 'object',
                properties: { q: { type: 'string' } },
                required: ['q'],
              },
            },
          ],
          calls
        ),
      },
    ];
    const fed = await federateMcpClients(clients);
    const result = await executeGqlAgainstMcps({
      query: 'mutation { helixWatch_searchGene(input: { q: "TP53" }) }',
      tools: fed.tools,
      clients,
    });
    expect(result.errors).toEqual([]);
    expect(calls).toEqual([{ name: 'search_gene', args: { q: 'TP53' } }]);
    const data = result.data as Record<
      string,
      { content: Array<{ text: string }> }
    >;
    expect(data.helixWatch_searchGene.content[0]!.text).toBe(
      'called search_gene'
    );
  });

  it('reports unknown fields without throwing', async () => {
    const fed = await federateMcpClients([]);
    const result = await executeGqlAgainstMcps({
      query: 'mutation { mystery(input: {}) }',
      tools: fed.tools,
      clients: [],
    });
    expect(result.data).toBeNull();
    expect(result.errors[0]!.field).toBe('mystery');
    expect(result.errors[0]!.error).toMatch(/no MCP tool registered/);
  });

  it('handles multiple selections in one mutation', async () => {
    const calls: Array<{ name: string; args: unknown }> = [];
    const clients: NamedMcpClient[] = [
      {
        name: 'fact',
        client: fakeClient(
          [
            {
              name: 'a',
              inputSchema: {
                type: 'object',
                properties: { x: { type: 'integer' } },
              },
            },
            {
              name: 'b',
              inputSchema: {
                type: 'object',
                properties: { y: { type: 'boolean' } },
              },
            },
          ],
          calls
        ),
      },
    ];
    const fed = await federateMcpClients(clients);
    const result = await executeGqlAgainstMcps({
      query: 'mutation { fact_a(input: { x: 7 }) fact_b(input: { y: true }) }',
      tools: fed.tools,
      clients,
    });
    expect(result.errors).toEqual([]);
    expect(calls).toEqual([
      { name: 'a', args: { x: 7 } },
      { name: 'b', args: { y: true } },
    ]);
  });

  it('returns a GraphQL parse error in the errors array', async () => {
    const fed = await federateMcpClients([]);
    const result = await executeGqlAgainstMcps({
      query: 'mutation { not valid graphql',
      tools: fed.tools,
      clients: [],
    });
    expect(result.errors[0]!.field).toBe('<parse>');
    expect(result.data).toBeNull();
  });
});
