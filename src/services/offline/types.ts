/**
 * Offline-First Architecture Types
 * Issue #421
 *
 * Type definitions for offline-first capabilities using IndexedDB
 */

/**
 * Generic data model for offline storage
 */
export interface OfflineData<T = any> {
  id: string;
  data: T;
  timestamp: number;
  status: "pending" | "synced" | "conflict";
  syncAttempts: number;
  lastSyncError?: string;
  metadata?: Record<string, any>;
}

/**
 * Sync queue entry
 */
export interface SyncQueueEntry {
  id: string;
  operation: "create" | "update" | "delete";
  resource: string;
  resourceId: string;
  data: any;
  timestamp: number;
  status: "pending" | "processing" | "completed" | "failed";
  retryCount: number;
  maxRetries: number;
  lastError?: string;
  priority: number; // Higher = higher priority
}

/**
 * Sync result from server
 */
export interface SyncResult {
  success: boolean;
  data?: any;
  error?: string;
  conflict?: ConflictInfo;
  retryAfter?: number; // milliseconds
}

/**
 * Conflict information
 */
export interface ConflictInfo {
  type: "update" | "delete" | "version-mismatch";
  serverVersion: number;
  clientVersion: number;
  serverData?: any;
  clientData?: any;
}

/**
 * Conflict resolution strategy result
 */
export interface ConflictResolution {
  resolved: boolean;
  strategy: "client-wins" | "server-wins" | "manual" | "merge";
  data?: any;
  requiresUserInput?: boolean;
}

/**
 * Offline storage adapter interface
 */
export interface IOfflineStorageAdapter {
  init(): Promise<void>;
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
  list<T>(pattern?: string): Promise<T[]>;
  exists(key: string): Promise<boolean>;
}

/**
 * Sync engine configuration
 */
export interface SyncEngineConfig {
  maxRetries: number;
  retryDelayMs: number;
  exponentialBackoffMultiplier: number;
  maxConcurrentSyncs: number;
  batchSizeLimit: number;
  conflictResolutionStrategy: "client-wins" | "server-wins" | "manual";
  enableCompression: boolean;
}

/**
 * Connectivity status
 */
export interface ConnectivityStatus {
  online: boolean;
  lastChecked: number;
  connectionType?: string;
  effectiveType?: "4g" | "3g" | "2g" | "slow-2g" | "unknown";
  downlink?: number; // Mbps
  rtt?: number; // Round trip time in ms
}

/**
 * Task configuration for offline handling
 */
export interface TaskConfiguration {
  id: string;
  name: string;
  description?: string;
  config: Record<string, any>;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  version: number;
}

/**
 * Offline event
 */
export interface OfflineEvent {
  type:
    | "sync_started"
    | "sync_completed"
    | "sync_failed"
    | "conflict_detected"
    | "connection_restored"
    | "connection_lost";
  timestamp: number;
  data?: any;
  error?: string;
}
