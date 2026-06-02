/**
 * Offline Storage Service
 * Issue #421
 *
 * Main service orchestrating offline-first architecture with auto-sync
 */

import { SyncResult, TaskConfiguration, SyncEngineConfig } from "./types.js";
import { IndexedDBAdapter } from "./indexedDbAdapter.js";
import { SyncQueueService } from "./syncQueue.js";
import {
  ConflictResolver,
  ConflictResolutionStrategy,
} from "./conflictResolver.js";
import { ConnectivityMonitor } from "./connectivityMonitor.js";
import logger from "../../config/logger.js";
import EventEmitter from "events";

/**
 * Main offline storage service combining all components
 */
export class OfflineStorageService extends EventEmitter {
  private adapter: IndexedDBAdapter;
  private syncQueue: SyncQueueService;
  private conflictResolver: ConflictResolver;
  private connectivityMonitor: ConnectivityMonitor;
  private config: SyncEngineConfig;
  private taskStorage: Map<string, TaskConfiguration> = new Map();
  private isInitialized: boolean = false;
  private syncHandler: ((entry: any) => Promise<SyncResult>) | null = null;

  constructor(config: Partial<SyncEngineConfig> = {}) {
    super();

    this.config = {
      maxRetries: config.maxRetries ?? 3,
      retryDelayMs: config.retryDelayMs ?? 1000,
      exponentialBackoffMultiplier: config.exponentialBackoffMultiplier ?? 1.5,
      maxConcurrentSyncs: config.maxConcurrentSyncs ?? 3,
      batchSizeLimit: config.batchSizeLimit ?? 50,
      conflictResolutionStrategy:
        config.conflictResolutionStrategy ?? "server-wins",
      enableCompression: config.enableCompression ?? false,
    };

    this.adapter = new IndexedDBAdapter();
    this.syncQueue = new SyncQueueService(this.adapter, this.config);
    this.connectivityMonitor = new ConnectivityMonitor();

    // Set up conflict resolver
    const strategy =
      this.config.conflictResolutionStrategy === "client-wins"
        ? ConflictResolutionStrategy.CLIENT_WINS
        : this.config.conflictResolutionStrategy === "manual"
          ? ConflictResolutionStrategy.MANUAL
          : ConflictResolutionStrategy.SERVER_WINS;

    this.conflictResolver = new ConflictResolver(strategy);

    // Set up event forwarding
    this.setupEventHandlers();
  }

  /**
   * Initialize the offline storage service
   */
  async init(): Promise<void> {
    if (this.isInitialized) {
      logger.debug("Offline storage service already initialized");
      return;
    }

    try {
      await this.adapter.init();
      this.connectivityMonitor.start();
      this.isInitialized = true;

      logger.info("Offline storage service initialized");
      this.emit("initialized");

      // Load task configurations
      await this.loadTaskConfigurations();
    } catch (error) {
      logger.error("Failed to initialize offline storage service", { error });
      throw error;
    }
  }

  /**
   * Store a task configuration offline
   */
  async storeTaskConfiguration(config: TaskConfiguration): Promise<void> {
    if (!this.isInitialized) {
      throw new Error("Offline storage not initialized");
    }

    try {
      const key = `task-${config.id}`;
      await this.adapter.set(key, config);
      this.taskStorage.set(config.id, config);

      logger.debug("Task configuration stored", { taskId: config.id });
      this.emit("task_stored", config);
    } catch (error) {
      logger.error("Failed to store task configuration", {
        taskId: config.id,
        error,
      });
      throw error;
    }
  }

  /**
   * Retrieve a task configuration
   */
  async getTaskConfiguration(
    taskId: string,
  ): Promise<TaskConfiguration | null> {
    if (!this.isInitialized) {
      throw new Error("Offline storage not initialized");
    }

    try {
      const key = `task-${taskId}`;
      const config = await this.adapter.get<TaskConfiguration>(key);
      return config ?? null;
    } catch (error) {
      logger.error("Failed to retrieve task configuration", { taskId, error });
      throw error;
    }
  }

  /**
   * Load all task configurations from storage
   */
  async loadTaskConfigurations(): Promise<TaskConfiguration[]> {
    try {
      const configs = await this.adapter.list<TaskConfiguration>();
      const filtered = configs.filter(
        (c) => c && typeof c === "object" && "id" in c,
      );

      filtered.forEach((config) => {
        if (config.id) {
          this.taskStorage.set(config.id, config);
        }
      });

      logger.debug("Task configurations loaded", { count: filtered.length });
      return filtered;
    } catch (error) {
      logger.error("Failed to load task configurations", { error });
      throw error;
    }
  }

  /**
   * Queue an offline operation
   */
  async queueOperation(
    resource: string,
    resourceId: string,
    operation: "create" | "update" | "delete",
    data?: any,
    priority?: number,
  ): Promise<string> {
    if (!this.isInitialized) {
      throw new Error("Offline storage not initialized");
    }

    return this.syncQueue.enqueue(
      resource,
      resourceId,
      operation,
      data,
      priority,
    );
  }

  /**
   * Set the sync handler for server communication
   */
  setSyncHandler(handler: (entry: any) => Promise<SyncResult>): void {
    this.syncHandler = handler;
    logger.debug("Sync handler registered");
  }

  /**
   * Manually trigger sync
   */
  async sync(): Promise<any> {
    if (!this.isInitialized) {
      throw new Error("Offline storage not initialized");
    }

    if (!this.syncHandler) {
      logger.warn("No sync handler registered, skipping sync");
      return { completed: 0, failed: 0, remaining: 0 };
    }

    return this.syncQueue.processQueue(this.syncHandler);
  }

  /**
   * Get sync queue stats
   */
  async getSyncStats(): Promise<any> {
    if (!this.isInitialized) {
      throw new Error("Offline storage not initialized");
    }

    return this.syncQueue.getQueueStats();
  }

  /**
   * Get connectivity status
   */
  getConnectivityStatus() {
    return this.connectivityMonitor.getStatus();
  }

  /**
   * Wait for connection
   */
  async waitForConnection(timeoutMs?: number): Promise<boolean> {
    return this.connectivityMonitor.waitForConnection(timeoutMs);
  }

  /**
   * Clear all offline data
   */
  async clear(): Promise<void> {
    if (!this.isInitialized) {
      throw new Error("Offline storage not initialized");
    }

    try {
      await this.adapter.clear();
      await this.syncQueue.clearQueue();
      this.taskStorage.clear();

      logger.info("Offline storage cleared");
      this.emit("cleared");
    } catch (error) {
      logger.error("Failed to clear offline storage", { error });
      throw error;
    }
  }

  /**
   * Set up event handlers
   */
  private setupEventHandlers(): void {
    // Forward sync queue events
    this.syncQueue.on("operation_queued", (entry) => {
      this.emit("operation_queued", entry);
    });

    this.syncQueue.on("operation_synced", (result) => {
      this.emit("operation_synced", result);
    });

    this.syncQueue.on("operation_failed", (result) => {
      this.emit("operation_failed", result);
    });

    this.syncQueue.on("sync_started", () => {
      this.emit("sync_started");
    });

    this.syncQueue.on("sync_completed", (result) => {
      this.emit("sync_completed", result);
    });

    this.syncQueue.on("sync_failed", (result) => {
      this.emit("sync_failed", result);
    });

    // Connectivity events
    this.connectivityMonitor.on("online", () => {
      logger.info("Back online, triggering sync");
      this.emit("online");

      // Auto-sync on reconnection
      if (this.syncHandler) {
        this.sync().catch((error) => {
          logger.error("Auto-sync failed", { error });
        });
      }
    });

    this.connectivityMonitor.on("offline", () => {
      logger.warn("Offline mode activated");
      this.emit("offline");
    });
  }

  /**
   * Shutdown service
   */
  shutdown(): void {
    this.connectivityMonitor.stop();
    this.adapter.close();
    this.isInitialized = false;
    logger.info("Offline storage service shutdown");
  }

  /**
   * Get all task configurations
   */
  async getAllTaskConfigurations(): Promise<TaskConfiguration[]> {
    return Array.from(this.taskStorage.values());
  }

  /**
   * Delete task configuration
   */
  async deleteTaskConfiguration(taskId: string): Promise<void> {
    try {
      const key = `task-${taskId}`;
      await this.adapter.delete(key);
      this.taskStorage.delete(taskId);

      logger.debug("Task configuration deleted", { taskId });
      this.emit("task_deleted", taskId);
    } catch (error) {
      logger.error("Failed to delete task configuration", { taskId, error });
      throw error;
    }
  }

  /**
   * Get queue entry history
   */
  async getQueueHistory(): Promise<any[]> {
    return this.syncQueue.getQueue();
  }
}

// Export singleton instance
let serviceInstance: OfflineStorageService | null = null;

export async function getOfflineStorageService(
  config?: Partial<SyncEngineConfig>,
): Promise<OfflineStorageService> {
  if (!serviceInstance) {
    serviceInstance = new OfflineStorageService(config);
    await serviceInstance.init();
  }
  return serviceInstance;
}
