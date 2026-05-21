/**
 * @a0n/edgework-sdk/knotgraph
 *
 * Typed client for knotgraph, the knotchain-native database. Wraps
 * AeonMcpClient with strongly-typed methods for createEntity, getEntity,
 * scanByBks, ingestBatch, tail, analyze, outliers, community, similarity.
 */

export { KnotgraphClient } from './client';
export type { KnotgraphClientOpts } from './client';
export type {
  AnalyzeQuery,
  AnalyzeResult,
  BksScanQuery,
  CommunityQuery,
  KnotgraphEntity,
  ModelManifest,
  OutliersQuery,
  Quantization,
  SimilarityQuery,
  TenantId,
  WeightChunkManifest,
  WeightChunkRef,
  WeightManifest,
  WeightSlabManifest,
  WeightSlabRef,
  WeightType,
} from './types';
export {
  clearWeightCaches,
  fetchModelManifest,
  fetchWeightManifest,
  loadWeightTensor,
  modelManifestKey,
  streamWeightSlabs,
  weightChunkBlobKey,
  weightChunkManifestKey,
  weightSlabBlobKey,
  weightSlabManifestKey,
} from './weights';
export type { SlabBatch, WeightFetcherConfig } from './weights';
