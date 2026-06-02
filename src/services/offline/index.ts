/**
 * Offline-First Architecture Exports
 * Issue #421
 *
 * Main entry point for offline-first capabilities
 */

export {
  OfflineData,
  SyncQueueEntry,
  SyncResult,
  ConflictInfo,
  ConflictResolution,
  IOfflineStorageAdapter,
  SyncEngineConfig,
  ConnectivityStatus,
  TaskConfiguration,
  OfflineEvent,
} from "./types.js";

export { IndexedDBAdapter, getIndexedDBAdapter } from "./indexedDbAdapter.js";

export { SyncQueueService } from "./syncQueue.js";

export {
  ConflictResolver,
  ConflictResolutionStrategy,
} from "./conflictResolver.js";

export {
  ConnectivityMonitor,
  getConnectivityMonitor,
} from "./connectivityMonitor.js";

export {
  OfflineStorageService,
  getOfflineStorageService,
} from "./offlineStorage.js";
