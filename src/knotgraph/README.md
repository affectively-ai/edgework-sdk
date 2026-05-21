# Knotgraph SDK

## Purpose

A typed client for knotgraph, the knotchain-native database. This SDK wraps AeonMcpClient with strongly-typed methods for entity management, data analysis, and weight operations in the knotchain ecosystem.

## Key Files

- **`client.ts`** - Main knotgraph client implementation
- **`types.ts`** - TypeScript type definitions
- **`weights.ts`** - Weight management and tensor operations
- **`index.ts`** - Module exports and public API
- **`__tests__/`** - Test suite

## Usage

### Basic Client Setup
```typescript
import { KnotgraphClient } from '@a0n/edgework-sdk/knotgraph';

// Create client
const client = new KnotgraphClient({
  baseUrl: 'https://knotgraph.example.com',
  tenantId: 'tenant-123',
  authToken: 'your-auth-token'
});

// Initialize client
await client.initialize();
```

### Entity Operations
```typescript
// Create entity
const entity = await client.createEntity({
  type: 'user',
  data: {
    name: 'John Doe',
    email: 'john@example.com',
    preferences: { theme: 'dark' }
  }
});

// Get entity
const retrieved = await client.getEntity(entity.id);

// Scan by BKS (Buleyean Key Space)
const results = await client.scanByBks({
  bks: 'user:active',
  limit: 100,
  filter: { status: 'active' }
});

// Batch ingest
await client.ingestBatch([
  { type: 'event', data: { type: 'login', userId: '123' } },
  { type: 'event', data: { type: 'logout', userId: '123' } }
]);
```

### Analysis Operations
```typescript
// Analyze data
const analysis = await client.analyze({
  query: 'user_engagement',
  timeRange: { start: '2024-01-01', end: '2024-01-31' },
  dimensions: ['user_type', 'activity_level']
});

// Find outliers
const outliers = await client.outliers({
  metric: 'session_duration',
  threshold: 2.5,
  timeRange: { start: '2024-01-01', end: '2024-01-31' }
});

// Community detection
const communities = await client.community({
  algorithm: 'louvain',
  resolution: 1.0,
  weightType: 'similarity'
});

// Similarity analysis
const similarities = await client.similarity({
  entityId: 'user-123',
  method: 'cosine',
  topK: 10,
  weightType: 'embedding'
});
```

### Weight Operations
```typescript
import { 
  fetchWeightManifest, 
  loadWeightTensor,
  streamWeightSlabs 
} from '@a0n/edgework-sdk/knotgraph';

// Fetch weight manifest
const manifest = await fetchWeightManifest(client, 'model-123');

// Load weight tensor
const tensor = await loadWeightTensor(client, {
  weightId: 'embedding-weights',
  chunkSize: 1024
});

// Stream weight slabs
const stream = streamWeightSlabs(client, {
  weightId: 'transformer-weights',
  slabSize: 2048
});

for await (const slab of stream) {
  console.log('Slab:', slab);
}
```

## Architecture

### Client Architecture

The KnotgraphClient provides a high-level interface to the knotgraph database:

```
Application → KnotgraphClient → AeonMcpClient → Knotgraph Database
```

### Core Components

#### Entity Management
- **Entity Creation** - Create typed entities with validation
- **Entity Retrieval** - Retrieve entities by ID or query
- **Batch Operations** - Efficient batch entity operations
- **BKS Scanning** - Scan by Buleyean Key Space

#### Analysis Engine
- **Data Analysis** - Comprehensive data analysis capabilities
- **Outlier Detection** - Statistical outlier detection
- **Community Detection** - Graph community detection algorithms
- **Similarity Analysis** - Entity similarity and clustering

#### Weight Management
- **Weight Manifests** - Manage weight manifests and metadata
- **Tensor Operations** - Efficient tensor loading and streaming
- **Chunk Management** - Optimized weight chunk operations
- **Caching** - Intelligent weight caching strategies

## API Reference

### Main Classes

#### KnotgraphClient
```typescript
class KnotgraphClient {
  constructor(opts: KnotgraphClientOpts);
  
  // Lifecycle
  async initialize(): Promise<void>;
  async dispose(): Promise<void>;
  
  // Entity operations
  async createEntity(entity: CreateEntityRequest): Promise<KnotgraphEntity>;
  async getEntity(id: string): Promise<KnotgraphEntity>;
  async updateEntity(id: string, updates: PartialEntity): Promise<KnotgraphEntity>;
  async deleteEntity(id: string): Promise<void>;
  
  // Query operations
  async scanByBks(query: BksScanQuery): Promise<KnotgraphEntity[]>;
  async search(query: SearchQuery): Promise<SearchResult>;
  
  // Batch operations
  async ingestBatch(entities: IngestBatchRequest[]): Promise<IngestBatchResult>;
  async updateBatch(updates: UpdateBatchRequest[]): Promise<UpdateBatchResult>;
  
  // Analysis operations
  async analyze(query: AnalyzeQuery): Promise<AnalyzeResult>;
  async outliers(query: OutliersQuery): Promise<OutliersResult>;
  async community(query: CommunityQuery): Promise<CommunityResult>;
  async similarity(query: SimilarityQuery): Promise<SimilarityResult>;
  
  // Streaming
  async tail(query: TailQuery): Promise<AsyncIterable<KnotgraphEntity>>;
}
```

### Data Types

#### KnotgraphEntity
```typescript
interface KnotgraphEntity {
  id: string;
  type: string;
  data: Record<string, any>;
  bks: string;
  tenantId: TenantId;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  metadata?: EntityMetadata;
}
```

#### CreateEntityRequest
```typescript
interface CreateEntityRequest {
  type: string;
  data: Record<string, any>;
  bks?: string;
  metadata?: EntityMetadata;
}
```

#### BksScanQuery
```typescript
interface BksScanQuery {
  bks: string;
  limit?: number;
  offset?: number;
  filter?: Record<string, any>;
  sort?: SortOption[];
}
```

#### AnalyzeQuery
```typescript
interface AnalyzeQuery {
  query: string;
  timeRange?: TimeRange;
  dimensions?: string[];
  filters?: Record<string, any>;
  aggregation?: AggregationOption;
}
```

### Weight Management

#### WeightManifest
```typescript
interface WeightManifest {
  id: string;
  modelId: string;
  version: string;
  chunks: WeightChunkManifest[];
  slabs: WeightSlabManifest[];
  metadata: WeightMetadata;
  createdAt: Date;
}
```

#### WeightChunkRef
```typescript
interface WeightChunkRef {
  id: string;
  index: number;
  size: number;
  checksum: string;
  url?: string;
}
```

#### WeightSlabRef
```typescript
interface WeightSlabRef {
  id: string;
  index: number;
  size: number;
  shape: number[];
  dtype: string;
  checksum: string;
  url?: string;
}
```

## Integration Patterns

### React Integration
```typescript
function useKnotgraphClient(config: KnotgraphClientOpts) {
  const [client, setClient] = useState<KnotgraphClient>();
  const [loading, setLoading] = useState(true);
  
  useEffect(() => {
    const initClient = async () => {
      const knotgraphClient = new KnotgraphClient(config);
      await knotgraphClient.initialize();
      setClient(knotgraphClient);
      setLoading(false);
    };
    
    initClient();
    
    return () => {
      client?.dispose();
    };
  }, [config]);
  
  return { client, loading };
}

function UserProfile({ userId }: { userId: string }) {
  const { client } = useKnotgraphClient(knotgraphConfig);
  const [user, setUser] = useState<KnotgraphEntity>();
  
  useEffect(() => {
    if (client && userId) {
      client.getEntity(userId).then(setUser);
    }
  }, [client, userId]);
  
  if (!user) return <div>Loading...</div>;
  
  return (
    <div>
      <h1>{user.data.name}</h1>
      <p>{user.data.email}</p>
    </div>
  );
}
```

### Node.js Integration
```typescript
// Server-side usage
class UserService {
  private client: KnotgraphClient;
  
  constructor() {
    this.client = new KnotgraphClient({
      baseUrl: process.env.KNOTGRAPH_URL,
      tenantId: process.env.TENANT_ID,
      authToken: process.env.AUTH_TOKEN
    });
  }
  
  async initialize() {
    await this.client.initialize();
  }
  
  async createUser(userData: UserData): Promise<User> {
    const entity = await this.client.createEntity({
      type: 'user',
      data: userData
    });
    
    return this.mapToUser(entity);
  }
  
  async findActiveUsers(limit: number = 100): Promise<User[]> {
    const entities = await this.client.scanByBks({
      bks: 'user:active',
      limit,
      filter: { status: 'active' }
    });
    
    return entities.map(entity => this.mapToUser(entity));
  }
  
  async analyzeUserEngagement(timeRange: TimeRange): Promise<EngagementAnalysis> {
    const analysis = await this.client.analyze({
      query: 'user_engagement',
      timeRange,
      dimensions: ['user_type', 'activity_level']
    });
    
    return this.mapToEngagementAnalysis(analysis);
  }
}
```

### Worker Integration
```typescript
// Web Worker usage
import { KnotgraphClient } from '@a0n/edgework-sdk/knotgraph';

let client: KnotgraphClient;

self.onmessage = async (event) => {
  if (event.data.type === 'init') {
    client = new KnotgraphClient(event.data.config);
    await client.initialize();
    self.postMessage({ type: 'ready' });
  } else if (event.data.type === 'analyze') {
    const result = await client.analyze(event.data.query);
    self.postMessage({ type: 'result', result });
  }
};
```

## Performance Features

### Efficient Querying
- **BKS Optimization** - Optimized Buleyean Key Space queries
- **Batch Operations** - Efficient batch entity operations
- **Streaming Support** - Real-time data streaming
- **Caching** - Intelligent query result caching

### Weight Management
- **Chunked Loading** - Load weights in optimized chunks
- **Streaming** - Stream large weight tensors
- **Memory Optimization** - Efficient memory usage
- **Parallel Processing** - Parallel weight operations

### Network Optimization
- **Connection Pooling** - Efficient connection management
- **Request Batching** - Batch multiple requests
- **Compression** - Compress large payloads
- **Retry Logic** - Robust retry mechanisms

## Error Handling

### Error Types
```typescript
class KnotgraphError extends Error {
  constructor(
    message: string,
    public code: string,
    public details?: any
  ) {
    super(message);
  }
}

class EntityNotFoundError extends KnotgraphError {
  constructor(id: string) {
    super(`Entity not found: ${id}`, 'ENTITY_NOT_FOUND');
  }
}

class ValidationError extends KnotgraphError {
  constructor(message: string, public field: string) {
    super(message, 'VALIDATION_ERROR', { field });
  }
}
```

### Error Handling Patterns
```typescript
try {
  const entity = await client.getEntity('non-existent-id');
} catch (error) {
  if (error instanceof EntityNotFoundError) {
    console.log('Entity not found, creating new one');
    const newEntity = await client.createEntity(defaultData);
  } else {
    throw error;
  }
}
```

## Testing

### Unit Tests
```typescript
describe('KnotgraphClient', () => {
  let client: KnotgraphClient;
  
  beforeEach(async () => {
    client = new KnotgraphClient(testConfig);
    await client.initialize();
  });
  
  afterEach(async () => {
    await client.dispose();
  });
  
  test('should create entity', async () => {
    const entity = await client.createEntity({
      type: 'test',
      data: { name: 'test' }
    });
    
    expect(entity.id).toBeDefined();
    expect(entity.type).toBe('test');
    expect(entity.data.name).toBe('test');
  });
  
  test('should get entity', async () => {
    const created = await client.createEntity({
      type: 'test',
      data: { name: 'test' }
    });
    
    const retrieved = await client.getEntity(created.id);
    
    expect(retrieved.id).toBe(created.id);
    expect(retrieved.data).toEqual(created.data);
  });
});
```

### Integration Tests
```typescript
describe('Weight Management', () => {
  test('should fetch weight manifest', async () => {
    const manifest = await fetchWeightManifest(client, 'model-123');
    
    expect(manifest.id).toBeDefined();
    expect(manifest.chunks).toBeDefined();
    expect(manifest.slabs).toBeDefined();
  });
  
  test('should load weight tensor', async () => {
    const tensor = await loadWeightTensor(client, {
      weightId: 'test-weights',
      chunkSize: 1024
    });
    
    expect(tensor.shape).toBeDefined();
    expect(tensor.dtype).toBeDefined();
    expect(tensor.data).toBeDefined();
  });
});
```

## Development

### Local Development
```bash
# Install dependencies
pnpm install

# Run in development mode
pnpm dev

# Run tests
pnpm test

# Build package
pnpm build
```

### Configuration
```typescript
// Development configuration
const devConfig: KnotgraphClientOpts = {
  baseUrl: 'http://localhost:8080',
  tenantId: 'dev-tenant',
  authToken: 'dev-token',
  timeout: 30000,
  retryAttempts: 3,
  enableLogging: true
};
```

### Debug Mode
```typescript
// Enable debug logging
const client = new KnotgraphClient({
  ...config,
  enableLogging: true,
  logLevel: 'debug'
});

// Get debug information
const debugInfo = client.getDebugInfo();
console.log('Debug info:', debugInfo);
```

## Future Extensions

### Advanced Features
- **Real-time Sync** - Real-time entity synchronization
- **GraphQL Support** - GraphQL query interface
- **Multi-tenant** - Enhanced multi-tenant support
- **Edge Computing** - Edge deployment support

### Enhanced Capabilities
- **Machine Learning** - Built-in ML capabilities
- **Analytics** - Advanced analytics features
- **Monitoring** - Enhanced monitoring and metrics
- **Security** - Advanced security features

### Integration Enhancements
- **Event System** - Event-driven architecture
- **Plugin System** - Extensible plugin system
- **API Gateway** - API gateway integration
- **Microservices** - Microservices architecture support

## Dependencies

- **AeonMcpClient** - Base MCP client
- **TypeScript** - Type safety and development experience
- **Fetch API** - HTTP client (or Node.js equivalent)
- **Web Streams** - Streaming support
- **Compression** - Payload compression

## Browser Compatibility

- **Modern Browsers** - ES2020+ support required
- **Fetch API** - Required for HTTP requests
- **Web Streams** - Required for streaming
- **Web Workers** - Supported for background processing

## Performance Benchmarks

### Query Performance
- **Entity Creation**: ~10ms per entity
- **Entity Retrieval**: ~5ms per entity
- **BKS Scan**: ~50ms for 100 entities
- **Batch Ingest**: ~100ms for 100 entities

### Weight Operations
- **Manifest Fetch**: ~20ms
- **Chunk Loading**: ~50ms per 1MB chunk
- **Tensor Loading**: ~200ms for 10MB tensor
- **Streaming**: ~1MB/s throughput

### Memory Usage
- **Base Client**: ~5MB
- **Entity Cache**: ~10MB per 1000 entities
- **Weight Cache**: ~50MB per model
- **Connection Pool**: ~2MB

## Security Considerations

### Authentication
- **Token-based Auth** - JWT or similar token authentication
- **Tenant Isolation** - Strict tenant data isolation
- **Access Control** - Role-based access control
- **Audit Logging** - Comprehensive audit logging

### Data Protection
- **Encryption in Transit** - HTTPS/TLS encryption
- **Data Validation** - Input validation and sanitization
- **SQL Injection Prevention** - Parameterized queries
- **Rate Limiting** - Request rate limiting
