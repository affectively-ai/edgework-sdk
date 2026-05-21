/**
 * Type surface for the knotgraph MCP client.
 *
 * Knotgraph is the knotchain-native database. Entities live as 54-dim
 * fp64 helix blocks. The application zone (dims 38-53) carries the row
 * payload; dims 11-17 carry the BKS invariant vector for ANN pruning.
 */

export interface TenantId {
  hi: number;
  lo: number;
}

/** A row written to / read from knotgraph. */
export interface KnotgraphEntity {
  tenant: TenantId;
  typeTag: number;
  entityId: number;
  /** Up to 16 fp64 fields, mapped into the application zone. */
  fields: number[];
}

/** Bks invariant query: nearest entities by topological distance. */
export interface BksScanQuery {
  tenant: TenantId;
  typeTag: number;
  bks: number[];
  k: number;
}

/** Generic analyze metric envelope (PageRank, betweenness, Tukey, ...). */
export interface AnalyzeQuery {
  tenant: TenantId;
  typeTag: number;
  metric: string;
  params?: Record<string, unknown>;
}

export interface AnalyzeResult {
  metric: string;
  values: Record<string, number> | number[];
  meta?: Record<string, unknown>;
}

export interface OutliersQuery {
  tenant: TenantId;
  typeTag: number;
  metric: string;
  method?: 'tukey-fence' | 'zscore' | 'iqr';
}

export interface CommunityQuery {
  tenant: TenantId;
  typeTag: number;
  algorithm?: 'louvain' | 'label-propagation';
}

export interface SimilarityQuery {
  tenant: TenantId;
  typeTag: number;
  entityId: number;
  k?: number;
}

// ── Weight storage (R2 + CDN, the cold-start-free path) ───────────────

/**
 * Weight type tag. The string is what shows up in the deterministic R2
 * path (`weights/<modelId>/layer<n>/<weightType>/...`). Stable across
 * model families so dedup can hit cross-model.
 */
export type WeightType =
  | 'q_proj'
  | 'k_proj'
  | 'v_proj'
  | 'o_proj'
  | 'gate_proj'
  | 'up_proj'
  | 'down_proj'
  | 'embed'
  | 'lm_head'
  | 'norm'
  | 'ssm_a'
  | 'ssm_b'
  | 'ssm_c'
  | 'ssm_d'
  | 'ssm_dt';

export type Quantization =
  | 'fp32'
  | 'fp16'
  | 'bf16'
  | 'q8_0'
  | 'q5_k'
  | 'q4_k'
  | 'q4_0';

/**
 * One chunk in a chunk-mode manifest. Keyed by content hash so two
 * models that happen to share a chunk reuse the same R2 blob.
 */
export interface WeightChunkRef {
  /** SHA-256 hex of the raw chunk bytes. Becomes the R2 filename. */
  hash: string;
  bytes: number;
}

/**
 * Resident-load manifest. One big chunk per fetch (default 64 MB).
 * Used by fat pods that can hold the matrix in memory.
 */
export interface WeightChunkManifest {
  mode: 'chunk';
  shape: [number, number];
  dtype: string;
  quant: Quantization;
  chunkBytes: number;
  totalBytes: number;
  chunks: WeightChunkRef[];
}

/**
 * Streaming row-slab manifest. Each slab is a contiguous range of W's
 * rows so the loader can compute output[rowStart..rowStart+slabRows]
 * += slab · x and immediately release the slab.
 */
export interface WeightSlabRef {
  rowStart: number;
  rowCount: number;
  hash: string;
  bytes: number;
}

export interface WeightSlabManifest {
  mode: 'stream';
  shape: [number, number];
  dtype: string;
  quant: Quantization;
  slabRows: number;
  totalBytes: number;
  slabs: WeightSlabRef[];
}

export type WeightManifest = WeightChunkManifest | WeightSlabManifest;

/**
 * The root manifest for a model. Lives at the top of the R2 prefix
 * and points at the per-(layerIdx, weightType) sub-manifests via the
 * deterministic path scheme.
 */
export interface ModelManifest {
  modelId: string;
  layerCount: number;
  hiddenDim: number;
  vocabSize: number;
  architecture: string;
  /** Optional parent commit hash for fine-tunes. */
  parentCommit?: string;
  publishedAt: number;
  weightTypes: WeightType[];
}

