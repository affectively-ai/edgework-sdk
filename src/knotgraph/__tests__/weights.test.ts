import { beforeEach, describe, expect, it } from 'vitest';
import {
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
} from '../weights';
import type {
  ModelManifest,
  WeightChunkManifest,
  WeightSlabManifest,
} from '../types';

const PREFIX = 'https://weights.test';

// Build a fake fetch that serves a fixed map of paths.
function buildFetch(map: Record<string, ArrayBuffer | object>) {
  const calls: string[] = [];
  const fetcher = async (url: string | URL): Promise<Response> => {
    const u = url.toString();
    calls.push(u);
    const key = u.replace(`${PREFIX}/`, '');
    const value = map[key];
    if (value === undefined) {
      return new Response(null, { status: 404 });
    }
    if (value instanceof ArrayBuffer) {
      return new Response(value, { status: 200 });
    }
    return new Response(JSON.stringify(value), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch: fetcher as unknown as typeof fetch, calls };
}

beforeEach(() => clearWeightCaches());

describe('knotgraph/weights — model manifest', () => {
  it('fetches the model manifest from the deterministic key', async () => {
    const model: ModelManifest = {
      modelId: 'gemma4-31b',
      layerCount: 40,
      hiddenDim: 4096,
      vocabSize: 256000,
      architecture: 'ssm',
      publishedAt: 1,
      weightTypes: ['ssm_a', 'ssm_b', 'ssm_c'],
    };
    const { fetch, calls } = buildFetch({
      [modelManifestKey('gemma4-31b')]: model,
    });
    const out = await fetchModelManifest(
      { r2BlobPrefix: PREFIX, fetch },
      'gemma4-31b'
    );
    expect(out).toEqual(model);
    expect(calls).toEqual([`${PREFIX}/weights/gemma4-31b/model.json`]);
  });

  it('caches model manifest across calls', async () => {
    const model: ModelManifest = {
      modelId: 'm',
      layerCount: 1,
      hiddenDim: 1,
      vocabSize: 1,
      architecture: 'x',
      publishedAt: 1,
      weightTypes: [],
    };
    const { fetch, calls } = buildFetch({ [modelManifestKey('m')]: model });
    const cfg = { r2BlobPrefix: PREFIX, fetch };
    await fetchModelManifest(cfg, 'm');
    await fetchModelManifest(cfg, 'm');
    expect(calls).toHaveLength(1);
  });
});

describe('knotgraph/weights — chunk mode (resident)', () => {
  it('loads and concatenates chunks in manifest order', async () => {
    const c0 = new Uint8Array([1, 2, 3, 4]).buffer;
    const c1 = new Uint8Array([5, 6, 7, 8]).buffer;
    const manifest: WeightChunkManifest = {
      mode: 'chunk',
      shape: [2, 4],
      dtype: 'fp16',
      quant: 'q4_k',
      chunkBytes: 4,
      totalBytes: 8,
      chunks: [
        { hash: 'aa', bytes: 4 },
        { hash: 'bb', bytes: 4 },
      ],
    };
    const { fetch } = buildFetch({
      [weightChunkManifestKey('m', 0, 'q_proj', 'q4_k')]: manifest,
      [weightChunkBlobKey('m', 0, 'q_proj', 'q4_k', 'aa')]: c0,
      [weightChunkBlobKey('m', 0, 'q_proj', 'q4_k', 'bb')]: c1,
    });
    const tensor = await loadWeightTensor(
      { r2BlobPrefix: PREFIX, fetch },
      'm',
      0,
      'q_proj',
      'q4_k'
    );
    expect(tensor).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(tensor!)).toEqual(
      new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
    );
  });

  it('returns null when manifest is missing', async () => {
    const { fetch } = buildFetch({});
    const out = await loadWeightTensor(
      { r2BlobPrefix: PREFIX, fetch },
      'nope',
      0,
      'q_proj',
      'q4_k'
    );
    expect(out).toBeNull();
  });

  it('returns null when one chunk is missing', async () => {
    const manifest: WeightChunkManifest = {
      mode: 'chunk',
      shape: [1, 4],
      dtype: 'fp16',
      quant: 'q4_k',
      chunkBytes: 4,
      totalBytes: 4,
      chunks: [{ hash: 'aa', bytes: 4 }],
    };
    const { fetch } = buildFetch({
      [weightChunkManifestKey('m', 0, 'q_proj', 'q4_k')]: manifest,
      // missing blob
    });
    const out = await loadWeightTensor(
      { r2BlobPrefix: PREFIX, fetch },
      'm',
      0,
      'q_proj',
      'q4_k'
    );
    expect(out).toBeNull();
  });

  it('caches the manifest across calls', async () => {
    const manifest: WeightChunkManifest = {
      mode: 'chunk',
      shape: [1, 1],
      dtype: 'fp16',
      quant: 'q4_k',
      chunkBytes: 1,
      totalBytes: 1,
      chunks: [{ hash: 'a', bytes: 1 }],
    };
    const { fetch, calls } = buildFetch({
      [weightChunkManifestKey('m', 0, 'q_proj', 'q4_k')]: manifest,
      [weightChunkBlobKey('m', 0, 'q_proj', 'q4_k', 'a')]: new Uint8Array([42])
        .buffer,
    });
    const cfg = { r2BlobPrefix: PREFIX, fetch };
    await fetchWeightManifest(cfg, 'm', 0, 'q_proj', 'q4_k', 'chunk');
    await fetchWeightManifest(cfg, 'm', 0, 'q_proj', 'q4_k', 'chunk');
    // 1 manifest fetch (cached on second call)
    expect(calls.filter((c) => c.endsWith('manifest.json'))).toHaveLength(1);
  });
});

describe('knotgraph/weights — streaming slab mode', () => {
  it('yields slabs in row order with bounded pipeline', async () => {
    const slab0 = new Uint8Array([10]).buffer;
    const slab1 = new Uint8Array([20]).buffer;
    const slab2 = new Uint8Array([30]).buffer;
    const manifest: WeightSlabManifest = {
      mode: 'stream',
      shape: [3, 1],
      dtype: 'fp16',
      quant: 'q4_k',
      slabRows: 1,
      totalBytes: 3,
      slabs: [
        { rowStart: 0, rowCount: 1, hash: 's0', bytes: 1 },
        { rowStart: 1, rowCount: 1, hash: 's1', bytes: 1 },
        { rowStart: 2, rowCount: 1, hash: 's2', bytes: 1 },
      ],
    };
    const { fetch } = buildFetch({
      [weightSlabManifestKey('m', 0, 'ssm_a', 'q4_k')]: manifest,
      [weightSlabBlobKey('m', 0, 'ssm_a', 'q4_k', 's0')]: slab0,
      [weightSlabBlobKey('m', 0, 'ssm_a', 'q4_k', 's1')]: slab1,
      [weightSlabBlobKey('m', 0, 'ssm_a', 'q4_k', 's2')]: slab2,
    });
    const yielded: number[] = [];
    for await (const batch of streamWeightSlabs(
      { r2BlobPrefix: PREFIX, fetch },
      'm',
      0,
      'ssm_a',
      'q4_k',
      2
    )) {
      yielded.push(batch.slab.rowStart, new Uint8Array(batch.bytes)[0]!);
    }
    expect(yielded).toEqual([0, 10, 1, 20, 2, 30]);
  });

  it('aborts the stream on missing slab', async () => {
    const manifest: WeightSlabManifest = {
      mode: 'stream',
      shape: [2, 1],
      dtype: 'fp16',
      quant: 'q4_k',
      slabRows: 1,
      totalBytes: 2,
      slabs: [
        { rowStart: 0, rowCount: 1, hash: 'a', bytes: 1 },
        { rowStart: 1, rowCount: 1, hash: 'b', bytes: 1 },
      ],
    };
    const { fetch } = buildFetch({
      [weightSlabManifestKey('m', 0, 'ssm_a', 'q4_k')]: manifest,
      [weightSlabBlobKey('m', 0, 'ssm_a', 'q4_k', 'a')]: new Uint8Array([1])
        .buffer,
      // 'b' missing
    });
    const yielded: number[] = [];
    for await (const batch of streamWeightSlabs(
      { r2BlobPrefix: PREFIX, fetch },
      'm',
      0,
      'ssm_a',
      'q4_k',
      2
    )) {
      yielded.push(batch.slab.rowStart);
    }
    // Stops cleanly after the first slab.
    expect(yielded).toEqual([0]);
  });

  it('yields nothing when manifest is missing', async () => {
    const { fetch } = buildFetch({});
    const collected: unknown[] = [];
    for await (const b of streamWeightSlabs(
      { r2BlobPrefix: PREFIX, fetch },
      'nope',
      0,
      'ssm_a',
      'q4_k'
    )) {
      collected.push(b);
    }
    expect(collected).toEqual([]);
  });
});
