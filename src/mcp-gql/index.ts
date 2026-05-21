/**
 * @a0n/edgework-sdk/mcp-gql
 *
 * Federated GraphQL surface over MCP. Discover every tool on every MCP
 * server you point it at, render the union as one SDL document, and
 * execute GraphQL mutations against the result. Tool calls go through
 * the SDK's race transport (HTTPS + WebSocket-flow + WebTransport-UDP),
 * so the GQL layer inherits the throughput win for free.
 *
 * Quick start:
 *
 *   import { AeonMcpClient } from '@a0n/edgework-sdk/mcp';
 *   import {
 *     federateMcpClients,
 *     printFederatedSdl,
 *     executeGqlAgainstMcps,
 *   } from '@a0n/edgework-sdk/mcp-gql';
 *
 *   const clients = [
 *     { name: 'helix-watch', client: new AeonMcpClient({ origin: 'https://helix-watch.edgework.ai' }) },
 *     { name: 'aunt-sandy',  client: new AeonMcpClient({ origin: 'https://aunt-sandy.edgework.ai' }) },
 *   ];
 *
 *   // 1. Discover everything → SDL
 *   const fed = await federateMcpClients(clients);
 *   console.log(printFederatedSdl(fed.schema));
 *
 *   // 2. Execute a GraphQL mutation against the union
 *   const result = await executeGqlAgainstMcps({
 *     query: 'mutation { helixWatch_searchGene(input: { q: "TP53" }) }',
 *     tools: fed.tools,
 *     clients,
 *   });
 */

export {
  federateMcpClients,
  printFederatedSdl,
  printFederatedMenu,
  type NamedMcpClient,
  type FederationResult,
} from './federate';

export {
  buildFederatedSchema,
  toolToGql,
  jsonSchemaToGqlType,
  namespacedFieldName,
  namespacedInputTypeName,
  pascalCase,
  camelCase,
  type McpToolDescriptor,
  type FederatedMcpToolDescriptor,
  type JsonSchemaNode,
  type ToolGqlBuilding,
} from './json-schema';

export {
  executeGqlAgainstMcps,
  type GqlExecutionInput,
  type GqlExecutionResult,
  type GqlFieldResult,
} from './executor';
