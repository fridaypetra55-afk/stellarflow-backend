/**
 * Sync Queue Service
 * Issue #421
 *
 * Manages offline operations and queues them for syncing when connectivity returns
 */

import { SyncQueueEntry, SyncResult } from "./types.js";
import { IOfflineStorageAdapter } from "./types.js";
import logger from "../../config/logger.js";
import EventEmitter from "events";

/**
 * Manages sync queue with priority, retries, and batching
 */
export class SyncQueueService extends EventEmitter {
  private adapter: IOfflineStorageAdapter;
  private queueKey: string = "sync-queue";
  private processingKey: string = "sync-processing";
  private maxRetries: number;
  private retryDelayMs: number;
  private exponentialBackoffMultiplier: number;
  private maxConcurrentSyncs: number;
  private batchSizeLimit: number;
  private isProcessing: boolean = false;
  private activeSyncs: Map<string, Promise<any>> = new Map();

  constructor(
    adapter: IOfflineStorageAdapter,
    config: {
      maxRetries?: number;
      retryDelayMs?: number;
      exponentialBackoffMultiplier?: number;
      maxConcurrentSyncs?: number;
      batchSizeLimit?: number;
    } = {},
  ) {
    super();
    this.adapter = adapter;
    this.maxRetries = config.maxRetries ?? 3;
    this.retryDelayMs = config.retryDelayMs ?? 1000;
    this.exponentialBackoffMultiplier =
      config.exponentialBackoffMultiplier ?? 1.5;
    this.maxConcurrentSyncs = config.maxConcurrentSyncs ?? 3;
    this.batchSizeLimit = config.batchSizeLimit ?? 50;
  }

  /**
   * Enqueue an operation for offline handling
   */
  async enqueue(
    resource: string,
    resourceId: string,
    operation: "create" | "update" | "delete",
    data?: any,
    priority: number = 0,
  ): Promise<string> {
    const entry: SyncQueueEntry = {
      id: `${resource}-${resourceId}-${Date.now()}`,
      operation,
      resource,
      resourceId,
      data,
      timestamp: Date.now(),
      status: "pending",
      retryCount: 0,
      maxRetries: this.maxRetries,
      priority,
    };

    try {
      const queue = await this.getQueue();
      queue.push(entry);
      await this.adapter.set(this.queueKey, queue);

      logger.debug("Operation enqueued", {
        entryId: entry.id,
        resource,
        resourceId,
        operation,
      });

      this.emit("operation_queued", entry);
      return entry.id;
    } catch (error) {
      logger.error("Failed to enqueue operation", {
        resource,
        resourceId,
        error,
      });
      throw error;
    }
  }

  /**
   * Get current queue
   */
  async getQueue(): Promise<SyncQueueEntry[]> {
    const queue = await this.adapter.get<SyncQueueEntry[]>(this.queueKey);
    return queue ?? [];
  }

  /**
   * Process sync queue
   */
  async processQueue(
    syncHandler: (entry: SyncQueueEntry) => Promise<SyncResult>,
  ): Promise<{ completed: number; failed: number; remaining: number }> {
    if (this.isProcessing) {
      logger.debug("Sync queue already processing, skipping");
      return {
        completed: 0,
        failed: 0,
        remaining: await this.getQueueLength(),
      };
    }

    this.isProcessing = true;
    let completed = 0;
    let failed = 0;

    try {
      this.emit("sync_started", { timestamp: Date.now() });

      while (true) {
        // Get pending entries sorted by priority
        const queue = await this.getQueue();
        if (queue.length === 0) break;

        const pending = queue
          .filter((e) => e.status === "pending")
          .sort((a, b) => b.priority - a.priority)
          .slice(0, Math.min(this.batchSizeLimit, this.maxConcurrentSyncs));

        if (pending.length === 0) break;

        // Process batch with concurrency limit
        const syncPromises = pending.map((entry) =>
          this.syncEntry(entry, syncHandler).then((result) => {
            if (result.success) {
              completed++;
            } else {
              failed++;
            }
            return result;
          }),
        );

        await Promise.all(syncPromises);
      }

      logger.info("Sync queue processing completed", { completed, failed });
      this.emit("sync_completed", { completed, failed, timestamp: Date.now() });
    } catch (error) {
      logger.error("Sync queue processing failed", { error });
      this.emit("sync_failed", { error: String(error), timestamp: Date.now() });
    } finally {
      this.isProcessing = false;
    }

    const remaining = await this.getQueueLength();
    return { completed, failed, remaining };
  }

  /**
   * Sync individual queue entry
   */
  private async syncEntry(
    entry: SyncQueueEntry,
    syncHandler: (entry: SyncQueueEntry) => Promise<SyncResult>,
  ): Promise<SyncResult & { entryId: string }> {
    const existingPromise = this.activeSyncs.get(entry.id);
    if (existingPromise) {
      return existingPromise;
    }

    const syncPromise = (async () => {
      try {
        // Mark as processing
        await this.updateEntryStatus(entry.id, "processing");

        // Call sync handler
        const result = await syncHandler(entry);

        if (result.success) {
          // Mark as completed and remove from queue
          await this.removeFromQueue(entry.id);
          this.emit("operation_synced", { entryId: entry.id, ...result });
        } else if (entry.retryCount < entry.maxRetries) {
          // Retry with backoff
          entry.retryCount++;
          entry.lastError = result.error;
          await this.updateEntry(entry);

          const delay = this.calculateBackoffDelay(entry.retryCount);
          this.emit("operation_retry", {
            entryId: entry.id,
            retryCount: entry.retryCount,
            delay,
          });

          setTimeout(() => {
            // Queue for retry
          }, delay);
        } else {
          // Mark as failed
          await this.updateEntryStatus(entry.id, "failed");
          this.emit("operation_failed", {
            entryId: entry.id,
            error: result.error,
            retries: entry.retryCount,
          });
        }

        return { ...result, entryId: entry.id };
      } catch (error) {
        logger.error("Sync entry error", { entryId: entry.id, error });
        entry.lastError = String(error);
        entry.retryCount++;
        await this.updateEntry(entry);
        return {
          success: false,
          error: String(error),
          entryId: entry.id,
        };
      } finally {
        this.activeSyncs.delete(entry.id);
      }
    })();

    this.activeSyncs.set(entry.id, syncPromise);
    return syncPromise;
  }

  /**
   * Update entry status
   */
  private async updateEntryStatus(
    entryId: string,
    status: string,
  ): Promise<void> {
    const queue = await this.getQueue();
    const entry = queue.find((e) => e.id === entryId);
    if (entry) {
      entry.status = status as any;
      await this.adapter.set(this.queueKey, queue);
    }
  }

  /**
   * Update full entry
   */
  private async updateEntry(entry: SyncQueueEntry): Promise<void> {
    const queue = await this.getQueue();
    const index = queue.findIndex((e) => e.id === entry.id);
    if (index >= 0) {
      queue[index] = entry;
      await this.adapter.set(this.queueKey, queue);
    }
  }

  /**
   * Remove entry from queue
   */
  private async removeFromQueue(entryId: string): Promise<void> {
    const queue = await this.getQueue();
    const filtered = queue.filter((e) => e.id !== entryId);
    await this.adapter.set(this.queueKey, filtered);
  }

  /**
   * Calculate exponential backoff delay
   */
  private calculateBackoffDelay(retryCount: number): number {
    return (
      this.retryDelayMs *
      Math.pow(this.exponentialBackoffMultiplier, retryCount - 1)
    );
  }

  /**
   * Get queue length
   */
  async getQueueLength(): Promise<number> {
    const queue = await this.getQueue();
    return queue.length;
  }

  /**
   * Get pending count
   */
  async getPendingCount(): Promise<number> {
    const queue = await this.getQueue();
    return queue.filter((e) => e.status === "pending").length;
  }

  /**
   * Clear queue
   */
  async clearQueue(): Promise<void> {
    await this.adapter.set(this.queueKey, []);
    logger.debug("Sync queue cleared");
  }

  /**
   * Get queue stats
   */
  async getQueueStats(): Promise<{
    total: number;
    pending: number;
    processing: number;
    failed: number;
  }> {
    const queue = await this.getQueue();
    return {
      total: queue.length,
      pending: queue.filter((e) => e.status === "pending").length,
      processing: queue.filter((e) => e.status === "processing").length,
      failed: queue.filter((e) => e.status === "failed").length,
    };
  }
}
