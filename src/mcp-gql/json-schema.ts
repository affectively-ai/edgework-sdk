/**
 * JSON Schema → x-gql GqlSchema IR translation.
 *
 * MCP servers expose tool argument types as JSON Schema (an `inputSchema`
 * property in `tools/list` results). To make those tools callable through
 * GraphQL we translate each tool's schema into:
 *
 *   - one named `input` GraphQL type per tool (containing the tool's args
 *     as fields), e.g. `input HelixWatch_SearchGeneInput { q: String! }`
 *   - one mutation field per tool that takes that input and returns a
 *     loose `JSON` scalar (the MCP `result.content` array).
 *
 * The output is a value of x-gql's `GqlSchema` IR — the same shape that
 * `schemaToGraphQL()` knows how to print as SDL.
 *
 * Scope (intentional limits, documented):
 *   - JSON Schema `oneOf`/`anyOf`/recursive `$ref` collapse to `JSON` scalar
 *   - `additionalProperties: true` becomes `JSON` scalar
 *   - Output type is always `JSON` (the MCP `tools/call` result envelope)
 *   - Subscriptions are not generated (MCP has no streaming primitive)
 */

import type { GqlArg, GqlField, GqlSchema, GqlType } from '@a0n/x-gql';

// ── JSON Schema (subset we care about) ─────────────────────────────────

export interface JsonSchemaNode {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  items?: JsonSchemaNode;
  enum?: unknown[];
  oneOf?: JsonSchemaNode[];
  anyOf?: JsonSchemaNode[];
  additionalProperties?: boolean | JsonSchemaNode;
  // Not handled: $ref, $defs, allOf, conditional schemas. They collapse to JSON.
}

export interface McpToolDescriptor {
  /** Bare tool name as the server reports it (e.g. "search_gene"). */
  name: string;
  description?: string;
  inputSchema?: JsonSchemaNode;
}

export interface FederatedMcpToolDescriptor extends McpToolDescriptor {
  /** Server short name used as a GraphQL field/type prefix. */
  server: string;
}

// ── Naming ──────────────────────────────────────────────────────────────

const RESERVED = new Set([
  'true',
  'false',
  'null',
  'query',
  'mutation',
  'subscription',
  'schema',
  'type',
  'input',
  'enum',
  'union',
  'interface',
]);

export function pascalCase(s: string): string {
  return s
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

export function camelCase(s: string): string {
  const p = pascalCase(s);
  const out = p.charAt(0).toLowerCase() + p.slice(1);
  return RESERVED.has(out) ? out + '_' : out;
}

/** "helix-watch" + "search_gene" → "helixWatch_searchGene" */
export function namespacedFieldName(server: string, tool: string): string {
  return `${camelCase(server)}_${camelCase(tool)}`;
}

/** "helix-watch" + "search_gene" → "HelixWatch_SearchGeneInput" */
export function namespacedInputTypeName(server: string, tool: string): string {
  return `${pascalCase(server)}_${pascalCase(tool)}Input`;
}

/** "search_gene" → "searchGene" (bare, no server prefix) */
export function bareFieldName(tool: string): string {
  return camelCase(tool);
}

/** "search_gene" → "SearchGeneInput" (bare, no server prefix) */
export function bareInputTypeName(tool: string): string {
  return `${pascalCase(tool)}Input`;
}

/**
 * Federation prefix policy.
 *   - 'on-collision' (default): bare names except where two servers
 *     expose the same bare tool name; collisions force the prefix.
 *   - 'always': every tool always carries the `<server>_` prefix.
 *   - 'never': all tools are bare; collisions overwrite.
 */
export type PrefixMode = 'on-collision' | 'always' | 'never';

// ── JSON Schema → GraphQL type (string form, for x-gql IR) ─────────────

/**
 * Translate a JSON Schema node into a GraphQL type *string* compatible with
 * x-gql's `GqlField.type` / `GqlArg.type` shape (which is the SDL type
 * fragment, e.g. `String!`, `[Int]`, `JSON`).
 *
 * Anything we can't faithfully represent collapses to `JSON`.
 */
export function jsonSchemaToGqlType(
  node: JsonSchemaNode | undefined,
  required: boolean
): string {
  const bang = required ? '!' : '';

  if (!node) return `JSON${bang}`;

  if (node.enum && node.enum.length > 0) {
    return `String${bang}`;
  }

  if (node.oneOf || node.anyOf) {
    return `JSON${bang}`;
  }

  const t = Array.isArray(node.type) ? node.type[0] : node.type;
  switch (t) {
    case 'string':
      return `String${bang}`;
    case 'integer':
      return `Int${bang}`;
    case 'number':
      return `Float${bang}`;
    case 'boolean':
      return `Boolean${bang}`;
    case 'array': {
      const inner = jsonSchemaToGqlType(node.items, true);
      return `[${inner}]${bang}`;
    }
    case 'object':
      // Nested object -- we collapse to JSON rather than minting an
      // anonymous nested input type. Tools whose schemas warrant proper
      // nested types should declare them at the top level.
      return `JSON${bang}`;
    default:
      return `JSON${bang}`;
  }
}

// ── Tool → GqlType (input) + GqlField (mutation) ───────────────────────

export interface ToolGqlBuilding {
  inputType: GqlType;
  mutation: GqlField;
}

export function toolToGql(
  tool: FederatedMcpToolDescriptor,
  usePrefix: boolean = true
): ToolGqlBuilding {
  const inputTypeName = usePrefix
    ? namespacedInputTypeName(tool.server, tool.name)
    : bareInputTypeName(tool.name);
  const fieldName = usePrefix
    ? namespacedFieldName(tool.server, tool.name)
    : bareFieldName(tool.name);

  const required = new Set(tool.inputSchema?.required ?? []);
  const properties = tool.inputSchema?.properties ?? {};

  // Each property becomes a field on the input type.
  const fields: GqlField[] = Object.entries(properties).map(
    ([propName, prop]) => {
      const isRequired = required.has(propName);
      const gqlType = jsonSchemaToGqlType(prop, isRequired);
      // Strip the trailing ! to put nullability into the dedicated field flag,
      // matching how x-gql's other types are constructed.
      const nullable = !isRequired;
      const baseType = gqlType.replace(/!$/, '');
      const field: GqlField = {
        name: camelCase(propName),
        type: baseType,
        nullable,
      };
      if (prop.description) {
        field.description = prop.description;
      }
      return field;
    }
  );

  // If the tool has no schema at all, the input type is empty -- we still
  // emit it so the SDL is valid GraphQL (no zero-field types). GraphQL
  // requires at least one field, so we add a placeholder.
  if (fields.length === 0) {
    fields.push({
      name: '_empty',
      type: 'Boolean',
      nullable: true,
      description: 'Placeholder; this tool takes no arguments.',
    });
  }

  const inputType: GqlType = {
    name: inputTypeName,
    fields,
    description: tool.description ?? `Input for ${tool.server}/${tool.name}`,
  };

  // The mutation takes a single `input` argument of the generated input type
  // and returns the loose `JSON` scalar (which the printer renders as-is).
  const mutationArgs: GqlArg[] = [
    {
      name: 'input',
      type: inputTypeName,
    },
  ];

  const mutation: GqlField = {
    name: fieldName,
    type: 'JSON',
    nullable: false,
    args: mutationArgs,
    description: tool.description ?? `MCP tool ${tool.server}/${tool.name}`,
  };

  return { inputType, mutation };
}

// ── Federated tool list → GqlSchema ────────────────────────────────────

/**
 * Build a complete `GqlSchema` IR from a flat list of federated tools.
 * The schema:
 *   - Declares one `input` type per tool
 *   - Declares one Mutation field per tool that takes that input
 *   - Adds a `JSON` scalar declaration via the schema's `types` array
 *     (x-gql's printer treats unknown type names as scalars by reference)
 */
export function buildFederatedSchema(
  tools: FederatedMcpToolDescriptor[],
  prefixMode: PrefixMode = 'on-collision'
): GqlSchema {
  const schema: GqlSchema = {
    types: [],
    queries: [],
    mutations: [],
    subscriptions: [],
    enums: [],
    unions: [],
  };

  // Count bare-name occurrences for the on-collision policy.
  const bareCount = new Map<string, number>();
  if (prefixMode === 'on-collision') {
    for (const tool of tools) {
      const bare = bareFieldName(tool.name);
      bareCount.set(bare, (bareCount.get(bare) ?? 0) + 1);
    }
  }

  for (const tool of tools) {
    let usePrefix = true;
    if (prefixMode === 'never') {
      usePrefix = false;
    } else if (prefixMode === 'on-collision') {
      const bare = bareFieldName(tool.name);
      usePrefix = (bareCount.get(bare) ?? 0) > 1;
    }
    const { inputType, mutation } = toolToGql(tool, usePrefix);
    schema.types.push(inputType);
    schema.mutations.push(mutation);
  }

  return schema;
}
