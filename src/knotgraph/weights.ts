/**
 * Knotgraph weight loader -- pure CDN read path.
 *
 * Fetches LLM weight tensors from R2 via deterministic, content-addressed
 * keys. Mirrors the Vickrey table cold-start template
 * (`apps/edge-workers/src/lib/knotgraph-vickrey.ts`):
 *   - Public bucket fetch with `cf: { cacheEverything: true }`
 *   - Deterministic key from (modelId, layerIdx, weightType)
 *   - One-year CDN TTL because chunks are content-addressed and immutable
 *   - **Knotgraph is not in this loop.** No MCP, no D1, no JSON-RPC.
 *
 * Two manifest modes:
 *   - 'chunk'  -- 64 MB chunks, for fat pods that hold W resident.
 *   - 'stream' -- row-slabs, for streaming matmul (memory ~= O(slab)).
 */

import type {
  ModelManifest,
  Quantization,
  WeightChunkManifest,
  WeightManifest,
  WeightSlabManifest,
  WeightSlabRef,
  WeightType,
} from './types';

// ── Configuration ──────────────────────────────────────────────────────

export interface WeightFetcherConfig {
  /** Public R2 bucket URL prefix, e.g. https://weights.knotgraph.dev */
  r2BlobPrefix: string;
  /** Optional override for global fetch (tests inject a stub). */
  fetch?: typeof globalThis.fetch;
  /** Override CDN TTL in seconds. Default: 1 year (content-addressed). */
  cacheTtlSeconds?: number;
}

const DEFAULT_CACHE_TTL = 31_536_000; // 1 year

function fetchWith(config: WeightFetcherConfig): typeof globalThis.fetch {
  return config.fetch ?? globalThis.fetch;
}

function cdnInit(config: WeightFetcherConfig): RequestInit {
  return {
    cf: {
      cacheEverything: true,
      cacheTtl: config.cacheTtlSeconds ?? DEFAULT_CACHE_TTL,
    },
    // The `cf` property is Cloudflare-specific; cast through unknown
    // so this module typechecks under standard lib.dom.fetch as well.
  } as unknown as RequestInit;
}

// ── Deterministic R2 paths ─────────────────────────────────────────────

function safeModelId(modelId: string): string {
  return modelId.replace(/\//g, '__');
}

function joinUrl(prefix: string, key: string): string {
  return `${prefix.replace(/\/$/, '')}/${key}`;
}

export function modelManifestKey(modelId: string): string {
  return `weights/${safeModelId(modelId)}/model.json`;
}

export function weightChunkManifestKey(
  modelId: string,
  layerIdx: number,
  weightType: WeightType,
  quant: Quantization
): string {
  return `weights/${safeModelId(modelId)}/layer${layerIdx}/${weightType}/${quant}/chunk/manifest.json`;
}

export function weightSlabManifestKey(
  modelId: string,
  layerIdx: number,
  weightType: WeightType,
  quant: Quantization
): string {
  return `weights/${safeModelId(modelId)}/layer${layerIdx}/${weightType}/${quant}/stream/manifest.json`;
}

export function weightChunkBlobKey(
  modelId: string,
  layerIdx: number,
  weightType: WeightType,
  quant: Quantization,
  chunkHash: string
): string {
  return `weights/${safeModelId(modelId)}/layer${layerIdx}/${weightType}/${quant}/chunk/${chunkHash}.bin`;
}

export function weightSlabBlobKey(
  modelId: string,
  layerIdx: number,
  weightType: WeightType,
  quant: Quantization,
  slabHash: string
): string {
  return `weights/${safeModelId(modelId)}/layer${layerIdx}/${weightType}/${quant}/stream/${slabHash}.bin`;
}

// ── In-isolate caches ──────────────────────────────────────────────────
//
// The CDN does the heavy lifting; per-isolate caches just avoid the
// round-trip on hot reads inside the same Worker invocation.

const manifestCache = new Map<string, WeightManifest>();
const modelManifestCache = new Map<string, ModelManifest>();

export function clearWeightCaches(): void {
  manifestCache.clear();
  modelManifestCache.clear();
}

// ── Manifest fetches ───────────────────────────────────────────────────

async function fetchJson<T>(
  config: WeightFetcherConfig,
  key: string
): Promise<T | null> {
  const url = joinUrl(config.r2BlobPrefix, key);
  const resp = await fetchWith(config)(url, cdnInit(config));
  if (!resp.ok) return null;
  return (await resp.json()) as T;
}

export async function fetchModelManifest(
  config: WeightFetcherConfig,
  modelId: string
): Promise<ModelManifest | null> {
  const cached = modelManifestCache.get(modelId);
  if (cached) return cached;
  const m = await fetchJson<ModelManifest>(config, modelManifestKey(modelId));
  if (m) modelManifestCache.set(modelId, m);
  return m;
}

export async function fetchWeightManifest(
  config: WeightFetcherConfig,
  modelId: string,
  layerIdx: number,
  weightType: WeightType,
  quant: Quantization,
  mode: 'chunk' | 'stream' = 'chunk'
): Promise<WeightManifest | null> {
  const key =
    mode === 'chunk'
      ? weightChunkManifestKey(modelId, layerIdx, weightType, quant)
      : weightSlabManifestKey(modelId, layerIdx, weightType, quant);
  const cached = manifestCache.get(key);
  if (cached) return cached;
  const m = await fetchJson<WeightManifest>(config, key);
  if (m) manifestCache.set(key, m);
  return m;
}

// ── Resident chunk loader (fat pods) ───────────────────────────────────

async function fetchBlob(
  config: WeightFetcherConfig,
  key: string
): Promise<ArrayBuffer | null> {
  const url = joinUrl(config.r2BlobPrefix, key);
  const resp = await fetchWith(config)(url, cdnInit(config));
  if (!resp.ok) return null;
  return await resp.arrayBuffer();
}

/**
 * Resident load: pull every chunk in parallel and concatenate. Used
 * when memory permits the full tensor and you want minimum latency.
 */
export async function loadWeightTensor(
  config: WeightFetcherConfig,
  modelId: string,
  layerIdx: number,
  weightType: WeightType,
  quant: Quantization
): Promise<ArrayBuffer | null> {
  const manifest = await fetchWeightManifest(
    config,
    modelId,
    layerIdx,
    weightType,
    quant,
    'chunk'
  );
  if (!manifest || manifest.mode !== 'chunk') return null;
  const chunks = (manifest as WeightChunkManifest).chunks;
  const buffers = await Promise.all(
    chunks.map((c) =>
      fetchBlob(
        config,
        weightChunkBlobKey(modelId, layerIdx, weightType, quant, c.hash)
      )
    )
  );
  if (buffers.some((b) => b === null)) return null;
  // Concatenate into one ArrayBuffer.
  const total = (manifest as WeightChunkManifest).totalBytes;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const b of buffers) {
    const u = new Uint8Array(b!);
    out.set(u, offset);
    offset += u.byteLength;
  }
  return out.buffer;
}

// ── Streaming slab loader (memory-constrained / SSM in-place math) ─────

export interface SlabBatch {
  slab: WeightSlabRef;
  bytes: ArrayBuffer;
}

/**
 * Stream row-slabs of W with a fixed pipeline depth. The async iterator
 * yields slabs in row order. The caller is expected to multiply each
 * slab into its accumulator and immediately drop the bytes -- the
 * iterator does not retain them after yielding.
 *
 * Pipeline depth controls how many slab fetches are in flight at once.
 * Default 4 hides CDN latency for typical hidden_dim=4096 layers.
 */
export async function* streamWeightSlabs(
  config: WeightFetcherConfig,
  modelId: string,
  layerIdx: number,
  weightType: WeightType,
  quant: Quantization,
  pipelineDepth = 4
): AsyncGenerator<SlabBatch, void, void> {
  const manifest = await fetchWeightManifest(
    config,
    modelId,
    layerIdx,
    weightType,
    quant,
    'stream'
  );
  if (!manifest || manifest.mode !== 'stream') return;
  const slabs = (manifest as WeightSlabManifest).slabs;

  // Pipeline: keep up to `pipelineDepth` fetches in flight.
  const inflight: Array<Promise<SlabBatch | null>> = [];
  let nextIdx = 0;

  const launch = (i: number) => {
    const slab = slabs[i]!;
    return fetchBlob(
      config,
      weightSlabBlobKey(modelId, layerIdx, weightType, quant, slab.hash)
    ).then((bytes) => (bytes ? { slab, bytes } : null));
  };

  // Prime the pipeline.
  while (nextIdx < slabs.length && inflight.length < pipelineDepth) {
    inflight.push(launch(nextIdx++));
  }

  while (inflight.length > 0) {
    // Slabs must yield in order, so wait on the head of the queue.
    const head = inflight.shift()!;
    const result = await head;
    if (!result) {
      // Slab missing -- abort the stream. Caller falls back.
      return;
    }
    yield result;
    if (nextIdx < slabs.length) {
      inflight.push(launch(nextIdx++));
    }
  }
}
