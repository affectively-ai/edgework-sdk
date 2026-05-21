/**
 * GQL → MCP executor.
 *
 * Parses a GraphQL `mutation` document with one or more selections, looks
 * up each selected field in the federated tool registry, and dispatches it
 * to the right `AeonMcpClient.callTool` over the SDK's race transport.
 *
 * Scope (intentional): we only execute MUTATION operations with concrete
 * field args (no variables, no fragments, no aliases for v1). This is the
 * exact subset wall needs to "self-program" against any MCP server.
 *
 * Why use the `graphql` npm package's `parse` and not a hand-rolled lexer?
 * Two reasons:
 *   1) `graphql` is already a transitive dep through `@a0n/x-gql`, so it
 *      costs us nothing extra in the bundle.
 *   2) `parse` returns a typed AST that catches every syntax error users
 *      will throw at us, with line/column reporting we'd otherwise have
 *      to reinvent. The execution logic is still ours.
 */

import { parse, type DocumentNode, type ValueNode } from 'graphql';
import type { NamedMcpClient } from './federate';
import {
  namespacedFieldName,
  bareFieldName,
  type FederatedMcpToolDescriptor,
} from './json-schema';

export interface GqlExecutionInput {
  query: string;
  /** Tools must be discovered ahead of time via federateMcpClients(). */
  tools: FederatedMcpToolDescriptor[];
  /** Named clients keyed by the same `name` used during federation. */
  clients: NamedMcpClient[];
}

export interface GqlFieldResult {
  field: string;
  result?: unknown;
  error?: string;
}

export interface GqlExecutionResult {
  data: Record<string, unknown> | null;
  errors: GqlFieldResult[];
}

// ── AST → JS value ──────────────────────────────────────────────────────

function valueNodeToJs(node: ValueNode): unknown {
  switch (node.kind) {
    case 'IntValue':
      return parseInt(node.value, 10);
    case 'FloatValue':
      return parseFloat(node.value);
    case 'StringValue':
    case 'EnumValue':
      return node.value;
    case 'BooleanValue':
      return node.value;
    case 'NullValue':
      return null;
    case 'ListValue':
      return node.values.map(valueNodeToJs);
    case 'ObjectValue': {
      const out: Record<string, unknown> = {};
      for (const f of node.fields) {
        out[f.name.value] = valueNodeToJs(f.value);
      }
      return out;
    }
    case 'Variable':
      throw new Error(
        `mcp-gql: variables are not supported yet (got $${node.name.value})`
      );
    default:
      throw new Error(`mcp-gql: unsupported value node kind ${node.kind}`);
  }
}

// ── Field name → tool descriptor lookup ────────────────────────────────

function buildFieldIndex(
  tools: FederatedMcpToolDescriptor[]
): Map<string, FederatedMcpToolDescriptor> {
  const index = new Map<string, FederatedMcpToolDescriptor>();
  // Count bare names to detect collisions.
  const bareCount = new Map<string, number>();
  for (const tool of tools) {
    const bare = bareFieldName(tool.name);
    bareCount.set(bare, (bareCount.get(bare) ?? 0) + 1);
  }
  // Register the prefixed name ALWAYS (so old queries keep working) and
  // the bare name only when there's no collision.
  for (const tool of tools) {
    const prefixed = namespacedFieldName(tool.server, tool.name);
    index.set(prefixed, tool);
    const bare = bareFieldName(tool.name);
    if ((bareCount.get(bare) ?? 0) === 1) {
      index.set(bare, tool);
    }
  }
  return index;
}

// ── Top-level executor ─────────────────────────────────────────────────

export async function executeGqlAgainstMcps(
  input: GqlExecutionInput
): Promise<GqlExecutionResult> {
  let doc: DocumentNode;
  try {
    doc = parse(input.query);
  } catch (err) {
    return {
      data: null,
      errors: [
        {
          field: '<parse>',
          error: (err as Error).message,
        },
      ],
    };
  }

  // Walk every operation in the document and execute every selection in
  // each one. We treat queries and mutations identically -- both route to
  // tools/call. (MCP itself doesn't distinguish read from write.)
  const data: Record<string, unknown> = {};
  const errors: GqlFieldResult[] = [];
  const fieldIndex = buildFieldIndex(input.tools);
  const clientIndex = new Map(input.clients.map((c) => [c.name, c.client]));

  for (const def of doc.definitions) {
    if (def.kind !== 'OperationDefinition') continue;
    if (def.operation === 'subscription') {
      errors.push({
        field: '<operation>',
        error: 'mcp-gql: subscriptions are not supported',
      });
      continue;
    }
    for (const sel of def.selectionSet.selections) {
      if (sel.kind !== 'Field') {
        errors.push({
          field: '<selection>',
          error: `mcp-gql: ${sel.kind} selections are not supported (use plain fields)`,
        });
        continue;
      }
      const fieldName = sel.name.value;
      const responseKey = sel.alias?.value ?? fieldName;
      const tool = fieldIndex.get(fieldName);
      if (!tool) {
        errors.push({
          field: fieldName,
          error: `mcp-gql: no MCP tool registered as ${fieldName}`,
        });
        continue;
      }
      const client = clientIndex.get(tool.server);
      if (!client) {
        errors.push({
          field: fieldName,
          error: `mcp-gql: no client for server ${tool.server}`,
        });
        continue;
      }

      // Pull `input:` arg if present; collapse to {} otherwise.
      let toolArgs: Record<string, unknown> = {};
      if (sel.arguments) {
        const inputArg = sel.arguments.find((a: { name: { value: string }; value: import("graphql").ValueNode }) => a.name.value === 'input');
        if (inputArg) {
          const v = valueNodeToJs(inputArg.value);
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            toolArgs = v as Record<string, unknown>;
          }
        }
      }

      try {
        const result = await client.callTool(tool.name, toolArgs);
        data[responseKey] = result;
      } catch (err) {
        errors.push({
          field: fieldName,
          error: (err as Error).message,
        });
      }
    }
  }

  return {
    data: Object.keys(data).length > 0 ? data : null,
    errors,
  };
}
