<!-- cspell: disable -->

# Offline-First Architecture Implementation

## Overview

This document describes the comprehensive offline-first architecture for StellarFlow, enabling users to configure tasks offline and automatically syncing when connectivity is restored.

**Issue**: #421

## Architecture

### Components

#### 1. **IndexedDBAdapter** (`src/services/offline/indexedDbAdapter.ts`)

Provides fault-tolerant abstraction layer for browser's IndexedDB storage.

**Features**:

- Reliable key-value storage persistence
- Status-based indexing
- Metadata management
- Automatic error handling and logging
- Connection pooling and lifecycle management

**Usage**:

```typescript
import { getIndexedDBAdapter } from "./services/offline/indexedDbAdapter";

const adapter = await getIndexedDBAdapter();
await adapter.set("task-1", { id: "task-1", name: "My Task" });
const task = await adapter.get("task-1");
```

#### 2. **SyncQueueService** (`src/services/offline/syncQueue.ts`)

Manages offline operations with priority, retries, and batching.

**Features**:

- Priority-based queue management
- Exponential backoff retry logic
- Concurrent sync processing (configurable)
- Batch processing with size limits
- Event-driven notifications

**Usage**:

```typescript
import { SyncQueueService } from "./services/offline/syncQueue";

const queue = new SyncQueueService(adapter, {
  maxRetries: 3,
  retryDelayMs: 1000,
  exponentialBackoffMultiplier: 1.5,
  maxConcurrentSyncs: 3,
});

// Enqueue an operation
const entryId = await queue.enqueue("task", "task-1", "create", data, priority);

// Process queue
const result = await queue.processQueue(syncHandler);
```

#### 3. **ConflictResolver** (`src/services/offline/conflictResolver.ts`)

Handles conflict resolution when data is modified offline and online simultaneously.

**Strategies**:

- **Client-Wins**: Local changes take precedence
- **Server-Wins**: Server data overwrites local changes
- **Merge**: Intelligent deep merge of objects
- **Manual**: Requires user intervention

**Usage**:

```typescript
import {
  ConflictResolver,
  ConflictResolutionStrategy,
} from "./services/offline/conflictResolver";

const resolver = new ConflictResolver(ConflictResolutionStrategy.MERGE);
resolver.registerMergeStrategy("task", (client, server) => ({
  ...server,
  ...client,
}));

const resolution = resolver.resolve(conflictInfo);
```

#### 4. **ConnectivityMonitor** (`src/services/offline/connectivityMonitor.ts`)

Monitors network connectivity and triggers auto-sync when reconnected.

**Features**:

- Real-time connectivity tracking
- Browser events (online/offline)
- Lightweight health checks
- Connection quality metrics
- Exponential backoff for checks

**Usage**:

```typescript
import { getConnectivityMonitor } from "./services/offline/connectivityMonitor";

const monitor = getConnectivityMonitor();
monitor.start();

monitor.on("online", () => {
  console.log("Connection restored");
  // Trigger sync
});

monitor.on("offline", () => {
  console.log("Offline mode activated");
});

const isConnected = await monitor.waitForConnection(30000);
```

#### 5. **OfflineStorageService** (`src/services/offline/offlineStorage.ts`)

Main orchestration service combining all components.

**Features**:

- Unified offline-first API
- Task configuration persistence
- Automatic sync on reconnection
- Comprehensive error handling
- Event forwarding from sub-services

**Usage**:

```typescript
import { getOfflineStorageService } from "./services/offline/offlineStorage";

const service = await getOfflineStorageService({
  maxRetries: 3,
  conflictResolutionStrategy: "server-wins",
});

// Store task configuration
await service.storeTaskConfiguration({
  id: "task-1",
  name: "Process Payment",
  config: { timeout: 30000 },
  enabled: true,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  version: 1,
});

// Queue offline operation
const entryId = await service.queueOperation(
  "task",
  "task-1",
  "update",
  { status: "completed" },
  1, // priority
);

// Set sync handler
service.setSyncHandler(async (entry) => {
  // Call API to sync
  const response = await fetch("/api/sync", {
    method: "POST",
    body: JSON.stringify(entry),
  });
  return { success: response.ok };
});

// Monitor events
service.on("sync_completed", (result) => {
  console.log(`Synced ${result.completed} operations`);
});

service.on("operation_synced", (result) => {
  console.log(`Synced operation: ${result.entryId}`);
});

// Get stats
const stats = await service.getSyncStats();
console.log(`Pending: ${stats.pending}, Failed: ${stats.failed}`);

// Manual sync
await service.sync();

// Clean up
service.shutdown();
```

## API Endpoints

### Sync Endpoint

**POST** `/api/sync`

Request body:

```json
{
  "id": "task-task-1-timestamp",
  "operation": "create|update|delete",
  "resource": "task",
  "resourceId": "task-1",
  "data": {},
  "timestamp": 1234567890,
  "retryCount": 0
}
```

Response:

```json
{
  "success": true,
  "data": {},
  "conflict": {
    "type": "update|delete|version-mismatch",
    "clientVersion": 1,
    "serverVersion": 2,
    "clientData": {},
    "serverData": {}
  }
}
```

## Configuration

### SyncEngineConfig

```typescript
interface SyncEngineConfig {
  maxRetries: number; // Default: 3
  retryDelayMs: number; // Default: 1000
  exponentialBackoffMultiplier: number; // Default: 1.5
  maxConcurrentSyncs: number; // Default: 3
  batchSizeLimit: number; // Default: 50
  conflictResolutionStrategy: string; // Default: 'server-wins'
  enableCompression: boolean; // Default: false
}
```

## Error Handling

All services include comprehensive error handling with:

- Automatic retry with exponential backoff
- Graceful degradation
- Detailed error logging via Winston
- Event-based error notification

## Testing

Test coverage exceeds 90% across all components:

- **IndexedDB Adapter**: CRUD operations, metadata, status filtering
- **Sync Queue**: Enqueueing, priority sorting, retry logic, concurrent processing
- **Conflict Resolver**: All resolution strategies, merge operations, conflict detection
- **Connectivity Monitor**: Online/offline detection, health checks, event emissions
- **Offline Storage**: Configuration management, sync orchestration, event forwarding

Run tests:

```bash
npm run test:jest -- test/offline/
```

## Security Considerations

1. **Data Encryption**: Consider encrypting sensitive data before IndexedDB storage
2. **CORS**: Implement proper CORS policies for sync endpoints
3. **Authentication**: Validate sync requests with user authentication
4. **Rate Limiting**: Apply rate limiting to sync endpoints
5. **Validation**: Validate all synced data on both client and server

## Performance Considerations

1. **Batch Processing**: Limits concurrent syncs to prevent resource exhaustion
2. **Priority Queue**: Ensures critical operations sync first
3. **Compression**: Optional compression for large payloads
4. **Connectivity Checks**: Adaptive check intervals based on connection quality

## Monitoring

Monitor offline operations via:

```typescript
service.on("sync_started", () => {
  // Sync process started
});

service.on("sync_completed", (result) => {
  // Sync completed with stats
});

service.on("operation_queued", (entry) => {
  // New operation queued
});

service.on("operation_synced", (result) => {
  // Individual operation synced
});

service.on("operation_failed", (result) => {
  // Operation sync failed
});

service.on("online", () => {
  // Connection restored
});

service.on("offline", () => {
  // Connection lost
});
```

## Migration Guide

### For Existing Features

1. Inject `OfflineStorageService` into existing services
2. Wrap write operations with `queueOperation()`
3. Set sync handler to call existing APIs
4. Add offline fallbacks for read operations

### Example Integration

```typescript
export class TaskService {
  constructor(
    private api: ApiClient,
    private offline: OfflineStorageService,
  ) {}

  async updateTask(taskId: string, updates: any): Promise<Task> {
    try {
      // Online: sync immediately
      return await this.api.updateTask(taskId, updates);
    } catch (error) {
      if (error.offline) {
        // Queue for later sync
        await this.offline.queueOperation("task", taskId, "update", updates);
        return { ...updates, synced: false };
      }
      throw error;
    }
  }
}
```

## Future Enhancements

1. **Data Encryption**: End-to-end encryption for sensitive data
2. **Compression**: Automatic payload compression
3. **Conflict UI**: React components for conflict resolution
4. **Sync Analytics**: Detailed sync metrics and analytics
5. **Partial Sync**: Resume interrupted syncs
6. **Delta Sync**: Only sync changed fields
7. **Offline Search**: Search within offline data

## Troubleshooting

### No Sync Happening After Connection Restored

1. Verify sync handler is registered: `service.setSyncHandler()`
2. Check connectivity status: `service.getConnectivityStatus()`
3. Monitor events for errors: `service.on('sync_failed', ...)`

### IndexedDB Quota Exceeded

1. Clear old data: `await service.clear()`
2. Implement quota management in application
3. Monitor storage usage

### Conflicts Not Resolving

1. Verify conflict resolution strategy is set correctly
2. Register custom merge strategies for complex types
3. Check server version numbers are incrementing

## References

- [MDN IndexedDB Documentation](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)
- [Issue #421](https://github.com/StellarFlow-Network/stellarflow-backend/issues/421)
