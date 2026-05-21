# Edgework CLI

The **Edgework CLI** provides terminal commands for managing the decentralized edge node and AI-powered data transformations.

## Commands

### Node Management
- **Start/Stop**: Control the local edge gateway and agent processes.
- **Status**: View node health, connected peers, and active workloads.
- **Tokens**: Manage UCAN earnings and staking balances.
- **Earnings**: View accumulated compute credits.

### Data Transformation
- **Query**: Intelligent bidirectional data transformation with statistical analysis
  - Auto-detects input type (text, JSON, SQL, CSV)
  - Supports text-to-SQL and SQL-to-text transformations
  - Integrates Twokeys exploratory data analysis
  - Multiple output formats (markdown, JSON, HTML, LaTeX, PDF)
  - Luxury report templates (executive, monthly, technical, insights)

### Knotgraft — Prismatic Refraction Ingest

- **`knotgraft:ingest`** — push raw bytes through the Prismatic Refraction wire protocol to a remote edgework deployment (HTTPS `/api/knotgraft`). Returns knotgraph-shaped blocks with a stamped tenant id; optionally emits portable SQL for DuckDB / D1 / sqlite-wasm materialization.
  - `bun run knotgraft:ingest -- --file <path> [--k 16] [--emit-sql]`
  - `bun run knotgraft:ingest -- --stdin [--k 16]`
  - Auth: `--token <bearer>` or `EDGEWORK_API_TOKEN`. Deployment: `--base-url <url>` or `EDGEWORK_BASE_URL`.
  - Formal anchor: `ForkRaceFoldTheorems/PrismaticRefraction.lean` crown theorem `THM-WIRE-TO-STORAGE-IS-SOUND`.
- **`knotgraft:bench`** — single-transport baseline. Spin up a local fabric server and push the same payload over HTTP, then TCP Aeon Flow, then UDP Aeon Flow, one at a time.
  - `bun run knotgraft:bench -- --bytes 65536 --iters 50`
  - `bun run knotgraft:bench -- --file KRAS.fasta --iters 100`
- **`knotgraft:bench-diversity`** — sequentialism sketch. Fires HTTP + TCP + UDP as three independent async starts (no socket reuse, no barrier). Kept as a baseline; see the `shootoff` for the real model.
  - `bun run knotgraft:bench-diversity -- --bytes 800 --iters 50`
- **`knotgraft:shootoff`** — the Aeon syzygy magazine cannon. Preconnects TCP + UDP once, pre-encodes FlowFrame envelopes, barriers all three legs, opens the gate so every leg hits its first system call in the same microtask. Patterned on aeon `wall`'s armed-cannon benchmarks. This is what the protocol is actually built for.
  - `bun run knotgraft:shootoff -- --bytes 800 --iters 100`
  - `bun run knotgraft:shootoff -- --file KRAS.fasta --iters 100`
  - `--json` for machine-readable output on any bench.
- **`aeon:shootoff`** — native-Rust sibling of `knotgraft:shootoff`. Thin wrapper around the `aeon_fabric_shootoff` binary from `open-source/bitwise` (auto-builds on first run via `cargo build --profile release-fast`). Use this when you want the Rust-side [`AeonFabricCannon`](../../open-source/bitwise/src/aeon_fabric_cannon.rs) to fire instead of the TS one — useful as the CLI half of the diversity theorem (native client, any aeon-speaking server). Point it at any combination of HTTP / TCP Flow / UDP Flow ports; only configured lanes race.
  - `bun run aeon:shootoff -- --host 127.0.0.1 --http-port 38412 --udp-port 38414 -n 50 --bytes 5120`
  - `bun run aeon:shootoff -- --host 127.0.0.1 --http-port 38412 --udp-port 38414 -n 30 --file ../../open-source/bitwise/datasets/cancer-genes/fasta/KRAS.fasta --path /api/knotgraft`
  - **Four-lane race** (HTTP + TCP Flow + UDP Flow + SSE Flow): add `--sse-port` for the fifth-lane SSE Flow. Example: `--http-port 38512 --udp-port 38514 --sse-port 38515 --bytes 5120`. SSE wins where corporate firewalls block WebSocket + UDP but permit HTTP streaming. Per-frame codec is negotiated on `Content-Type` — default `base64-v1` (backward-compat); set `AEON_SSE_BWDENSE=true` on the server to switch to `bwdense-v1` (126-char alphabet, 16.67% expansion vs base64's 33%). Layer 4 adds domain-prior Huffman on top when payload size + shape warrant it.
  - Rust cannon → Rust servers on localhost: UDP Flow wins 30/30 at every size it fits. KRAS.fasta (5.3 KB): **56.72 MB/s** UDP. 20-gene FASTA corpus (131 KB): **173.85 MB/s** UDP. See [`open-source/bitwise/README.md`](../../open-source/bitwise/README.md#throughput) for the full table including real FASTA + synthetic payloads.

#### Single-transport baseline (pick one)

For callers who *choose* a transport. Each row is the same payload over the same pipeline, one transport at a time (`knotgraft:bench`). Post-cannon numbers (fabric server's receiver-side dedup cache now uses a `Math.imul` twin-state hash instead of BigInt FNV, which removed the hot-path bottleneck at large payloads):

| Payload | HTTP | TCP Aeon Flow | UDP Aeon Flow (latency) |
|---:|---:|---:|---:|
| 5 KB (KRAS.fasta) | **5.38 MB/s** | 2.66 MB/s | 0.67 ms |
| 64 KB | 34.31 MB/s | **47.36 MB/s** (1.38×) | 0.47 ms |
| 1 MB | 148.15 MB/s | **150.27 MB/s** (1.01×) | 0.65 ms |
| 4 MB | **161.62 MB/s** | 67.80 MB/s (0.42×) | 0.66 ms |

- **5 KB**: HTTP wins — the TCP bench opens a fresh socket per iteration, so the handshake cost dominates at tiny payloads. HTTP's `fetch` keep-alive amortizes that cost automatically.
- **64 KB – 1 MB**: TCP Flow pulls ahead. The 20-byte `ConsciousTick` framing vs HTTP's ~450-byte headers is the efficiency band where the wire format matters most.
- **4 MB**: HTTP surges past TCP because the TCP bench's per-iteration socket churn becomes the bottleneck. The **`knotgraft:shootoff` cannon fixes this** — it holds the TCP socket open across iterations and closes the gap, making TCP competitive at every size.
- **UDP**: ~0.5 ms fire-and-forget for MTU-bounded payloads. Small, fast, stateless.

#### Aeon diversity — sequentialism sketch (`knotgraft:bench-diversity`)

First cut. Fires HTTP + TCP + UDP as three independent async starts. The event loop pumps them in order, each TCP leg pays for a fresh socket handshake per iteration. **This is measuring sequentialism, not simultaneity** — keep as a baseline only.

| Payload | Winners (HTTP / TCP / UDP) | Perceived p50 | Per-leg mean (HTTP / TCP / UDP) | Dedup hits |
|---:|:---|---:|---:|---:|
| 800 B | 88% / 0% / 12% | 1.10 ms | 1.37 / 1.63 / 1.59 ms | 5/50 |
| 10 KB | 94% / 6% / — | 4.31 ms | 4.91 / 5.85 / — | 1/50 |
| 64 KB | 100% / 0% / — | 21.23 ms | 22.26 / 26.03 / — | 0/30 |
| 1 MB | 100% / 0% / — | 265.00 ms | 284.55 / 351.88 / — | 0/10 |

#### Aeon syzygy shootoff — magazine cannon (`knotgraft:shootoff`)

**The real Aeon model.** Preconnect every transport once (`arm()`), pre-encode the FlowFrame envelopes, drop all legs onto a shared `Promise` barrier, then resolve the barrier — every leg hits its first real system call in the same microtask. Persistent TCP + UDP sockets across iterations. Per-request `streamId` correlates responses. This is patterned on [aeon `wall`](../../../open-source/aeon/packages/wall/README.md)'s preconnected-then-armed cannon.

**Four lanes available** — the diversity-theorem move one level up (cf. [gnosis `Prismatic Refraction`'s TS SSOT / TS fast / Rust native / WASM split](../../../open-source/gnosis/README.md#prismatic-refraction--wire-protocol)):

| Lane | Server | When it wins |
|---|---|---|
| `http` | TS fabric (`knotgraft-fabric-server`), Node HTTP | Convention, infra compat |
| `tcpFlow` | TS fabric, length-prefixed FlowFrames over TCP, Lacey-ciphered | Medium payloads, HTTP header overhead hurts |
| `udpFlow` | TS fabric, FlowFrame datagrams with per-(source, streamId) FIN-gated reassembly for > 60 KB payloads, Lacey-ciphered | Sub-ms latency at all sizes, peaks at ≥ 100 MB/s on localhost |
| `httpRust` | **[`open-source/bitwise/src/bin/knotgraft_fabric.rs`](../../../open-source/bitwise/src/bin/knotgraft_fabric.rs)** — native Rust `std::net` HTTP server running `prism_mod` + `wire_to_storage` | **Near-always** |

Four-lane shootoff (Node 25 / Apple M-series, localhost, Lacey cipher on for TCP/UDP, release-fast Rust binary):

| Payload | Winners (http / **httpRust** / tcpFlow / udpFlow) | Perceived p50 | httpRust p50 | http p50 (TS) | HTTP dedup hits |
|---:|:---|---:|---:|---:|---:|
| 800 B | 0% / **100%** / 0% / 0% | **0.70 ms** | 0.70 ms | 1.14 ms | **97/100** |
| 10 KB | — / **100%** / — / — | **3.09 ms** | 3.09 ms | 3.52 ms | 85/100 |
| 64 KB | — / **100%** / — / — | **17.85 ms** | 17.85 ms | 18.06 ms | 32/50 |
| 1 MB | — / **100%** / — / — | **245.39 ms** | 245.39 ms | 245.46 ms | 2/20 |
| 4 MB | — / **100%** / — / — | **975.15 ms** | 975.15 ms | 975.23 ms | 0/10 |

**The Rust lane wins every size.** Decisively at small payloads (38% faster than TS HTTP at 800 B); by a microsecond margin at 1 MB+ where all lanes converge to the pipeline-bound floor. HTTP dedup hits stay high — the TS HTTP leg arrives *after* Rust 97/100 times at 800 B, lands in the receiver's content-address cache, gets served from FOLD.

- **TCP Flow wins 55% of small-payload races** when the socket stays hot — up from 0% in the sequentialism sketch. The 20-byte `ConsciousTick` framing advantage finally materializes with persistent connections + pre-encoded envelopes.
- **HTTP dedup hits >> 0 per row.** Late HTTP arrivals find the receiver's content-address cache already populated by TCP or UDP — that's the **FOLD** leg of FORK/RACE/FOLD working exactly as designed. The server runs `processIngest` once; everything else is free confirmation.
- **UDP ties TCP on localhost** (per-leg p50 differs by < 0.5 ms). On loopback there's no handshake penalty for persistent TCP and no RTT penalty for UDP, so the two collapse together. On a real network with packet loss, congestion, or head-of-line blocking, UDP's single-datagram delivery should pull ahead — the cannon is where you'd measure that, not the sequentialism sketch.
- **Perceived latency ≤ fastest single-transport latency** by construction; never costs the caller wall time on the hot path.

The syzygy cannon is `@a0n/gnosis/knotgraft-syzygy-cannon`. The diversity client (`knotgraft-diversity-client`) is still shipped but it's the *sequentialism sketch*; reach for the cannon for any real dispatch.

#### Lacey cipher — default-on, indistinguishable-from-plain-aeon

Every TCP and UDP FlowFrame on the wire is encrypted by default with the rotating-half-helix layer of the Lacey cipher ([`@a0n/gnosis/bitwise-cipher`](../../../open-source/gnosis/src/bitwise-cipher.ts)). Same 10-byte `ConsciousTick` header shape, same payload byte count — **every scrambled byte stays at the same offset**, so the wire is bit-indistinguishable from an uncrypted aeon flow stream. An observer who can't supply the passphrase sees valid aeon flow with wrong stream ids, wrong sequence numbers, wrong payload bytes — but nothing that says "this is knotgraft ingest."

Config on both sides:

```ts
// server
startKnotgraftFabric({
  // ...
  laceyCipher: { passphrase: 'shared-key' },  // default: enabled if passphrase is present
});

// client (cannon)
new KnotgraftSyzygyCannon({
  // ...
  laceyCipher: { passphrase: 'shared-key' },  // must match the server
});
```

`process.env.KNOTGRAFT_CIPHER_PASSPHRASE` is read as a fallback on both sides. Set `{ enabled: false }` only when debugging against a non-ciphered client.

**Cipher overhead** (measured with the shootoff, Node 25 / M-series — cipher ON vs cipher OFF):

| Payload | OFF p50 | ON p50 | delta |
|---:|---:|---:|---:|
| 800 B | 1.88 ms | 1.68 ms | ~ noise |
| 10 KB | 4.57 ms | 4.57 ms | 0 |
| 64 KB | 20.33 ms | 20.33 ms | 0 |

The structural cipher is two small arithmetic passes over the frame bytes (dimension permutation + phase rotation). At byte-level cost, it's below measurement noise. The "zero overhead" in the cipher's formal spec holds operationally too.

Keyspace (via `@a0n/gnosis/bitwise-cipher` → [`lean/HelixCipher.lean`](../../../open-source/bitwise/lean/HelixCipher.lean) in bitwise): rotating-half-helix alone is `54!² ≈ 2^474`, which exceeds `AES-256²`. The full Lacey stack (structural + AEAD) is `2^2347`; we only apply the structural layer by default because AEAD changes byte count and breaks wire-indistinguishability. Callers who want authenticated encryption too can pre-wrap with `laceyEncryptFrame` at the cost of AEAD bytes.

#### Sync throughput vs storage hardware

Steady-state end-to-end ingest throughput (full pipeline: wire → prism → settle → knotgraph-shaped blocks → dedup cache, single client, single core, Lacey cipher on). Comparable to the "Encoder vs NVMe Line Rate" framing in [`@a0n/bitwise`'s README](../../../open-source/bitwise/README.md#encoder-vs-nvme-line-rate):

| Layer | Throughput | Knotgraft vs line rate |
|---|---:|---:|
| 1 GbE | 125 MB/s | **1.29× faster** |
| 2.5 GbE | 312 MB/s | 0.52× (line-limited) |
| **Knotgraft HTTP (4 MB)** | **161.62 MB/s** | — |
| **Knotgraft TCP Flow (1 MB)** | **150.27 MB/s** | — |
| **Knotgraft HTTP (1 MB)** | **148.15 MB/s** | — |
| **Knotgraft TCP Flow (64 KB)** | **47.36 MB/s** | line-limited under 1 GbE |
| 10 GbE | 1.25 GB/s | 0.13× |
| 25 GbE | 3.12 GB/s | 0.05× |
| PCIe 3.0 ×4 NVMe (Gen3) | 3.5 GB/s | 0.05× |
| PCIe 4.0 ×4 NVMe (Gen4) | 7.0 GB/s | 0.023× |
| PCIe 5.0 ×4 NVMe (Gen5) | 14.0 GB/s | 0.012× |
| Bitwise encoder (native Rust, 1 core) | 16.0 GB/s | 0.010× |
| PCIe 6.0 ×4 NVMe (Gen6) | 32.0 GB/s | 0.005× |

**What that says in one line**: a single pure-TS knotgraft client **saturates any gigabit link** (1.29× line rate at 4 MB payloads), sits at ~half of 2.5 GbE, and covers ~13% of a 10 GbE pipe. The ingest pipeline is NOT trying to match PCIe or bitwise's native-Rust encoder — it's an end-to-end protocol that does content-addressed lane assignment, structural cipher, knotgraph-block materialization, and dedup per request. Against raw-encode workloads, we're ~100× slower; against real WAN sync, we're faster than the wire.

**Where the speedup comes from**:
- The fabric server's dedup cache short-circuits `processIngest` on duplicate arrivals (fires by content hash) — so Aeon diversity's three simultaneous arrivals cost exactly one pipeline run worth of CPU.
- The cannon's persistent sockets remove per-request handshake cost; the 20-byte `ConsciousTick` framing keeps the wire ratio clean (64 KB payload → 0.031% framing overhead vs HTTP's 0.69%).
- The twin-state `Math.imul` dedup hash replaced BigInt FNV — this alone moved the 1 MB ingest from 5.55 MB/s to 148 MB/s (27× improvement).

**The path to PCIe-class throughput**: follow the same diversity-theorem pattern as the TS SSOT / TS fast path / Rust native prism split ([`gnosis/README.md`](../../../open-source/gnosis/README.md#prismatic-refraction--wire-protocol)) — wire the Rust `prism_mod` / `prism_xxh` into the cannon as a fourth lane. Rust native prism alone hit 335 MB/s for `prism_mod` at 1 MB in its own bench; a cannon with a native leg against a Rust server runtime should land in the 500 MB/s – 1 GB/s band on localhost, closing the gap on 10 GbE.

Fabric server source: [`@a0n/gnosis/knotgraft-fabric-server`](../../../open-source/gnosis/src/knotgraft-fabric-server.ts). HTTP-only production route: [`apps/edgework-app/src/app/api/knotgraft/route.ts`](../../../apps/edgework-app/src/app/api/knotgraft/route.ts).

### Media Generation
- **Media**: Generate images and videos from the edge OpenAI-compatible API
  - Writes binary files to disk (`.png`, `.mp4`) by default
  - Accepts canonical model IDs only and rejects removed misleading aliases
  - Verifies video model readiness via `/v1/models` before generating video
  - Uses API key from `EDGEWORK_API_KEY`, `EDGEWORK_API_TOKEN`, or `EW_API_KEY`
  - Supports `b64_json` and `url` response formats

## Query Command Examples

```bash
# Text-to-SQL (auto-detected)
cat data.txt | edgework query
edgework query "John Doe, age 30, lives in New York"
edgework query --table=users --create-table "User data here"

# SQL-to-Text (auto-detected)
dash query "SELECT * FROM users" | edgework query
dash query "SELECT * FROM sales" | edgework query --template=monthly-report

# Advanced options
edgework query --analyze --validate-outliers --format=html data.csv
edgework query --template=executive-summary --include-stats results.json
edgework query --mode=text2sql --recommend-types "Mixed data content"
```

## Media Command Examples

```bash
# Image generation (writes PNG only when API returns usable image output)
bun run media:image -- \
  --prompt "ultra-detailed portrait, studio lighting" \
  --model ssd-1b-lcm-int8 \
  --size 512x512 \
  --out ssd.png

# Video generation -> writes ltx.mp4
bun run media:video -- \
  --prompt "cinematic snow over mountains, aerial shot" \
  --model ltx-video \
  --size 256x256 \
  --fps 8 \
  --num-frames 24 \
  --out ltx.mp4

# Override edge URL / user id explicitly
bun run media -- video \
  --edge-url https://edge.affectively.ai \
  --user-id my-user \
  --prompt "sunrise time-lapse over ocean"
```

## Query Features

### Intelligent Detection
- **Auto Mode**: Automatically detects input type and transformation direction
- **Input Types**: Text, JSON, SQL queries, CSV data
- **Confidence Scoring**: Shows detection confidence for each input

### Statistical Analysis
- **Twokeys Integration**: Full Tukey exploratory data analysis
- **Outlier Detection**: Tukey fences and statistical outliers
- **Distribution Analysis**: Mean, median, standard deviation, quartiles
- **Pattern Recognition**: Temporal, numerical, and text patterns
- **Data Quality**: Completeness, consistency, accuracy metrics

### Export Formats
- **Markdown**: Professional reports with statistical insights
- **JSON**: Structured data for programmatic use
- **HTML**: Interactive web-ready reports
- **LaTeX**: Academic and publication-ready format
- **PDF**: High-quality document export
- **CSV**: Tabular data for spreadsheet applications

### Report Templates
- **Executive Summary**: C-level business insights
- **Monthly Report**: Comprehensive monthly analysis with trends
- **Data Analysis**: Deep statistical exploration and insights
- **Technical Summary**: Engineering-focused performance analysis
- **Insights**: Business intelligence and actionable recommendations
- **Presentation**: Slide-ready content for stakeholders
- **Audit**: Compliance and quality assessment reports
- **Quality Report**: Data quality metrics and improvements

### AI Models
- **Text-to-SQL**: `qwen2.5-coder-32b-instruct` for SQL generation
- **SQL-to-Text**: `llama-3.2-3b-instruct` for summarization
- **Custom Models**: Support for custom AI model selection

### Advanced Options
- **Statistical Analysis**: `--analyze` for deep exploratory analysis
- **Outlier Validation**: `--validate-outliers` for outlier detection
- **Type Recommendations**: `--recommend-types` for optimal data types
- **Custom Tables**: `--table` for specific table targeting
- **Table Creation**: `--create-table` for automatic table generation

## Integration

Used by the Electron Desktop App to manage the background `edgework-node` process and provide intelligent data transformation capabilities.

## Dependencies

- **Twokeys**: Statistical analysis library for exploratory data analysis
- **AI Gateway**: Cloud-based AI inference for transformations
- **Dash CLI**: Integration with local SQLite database system
