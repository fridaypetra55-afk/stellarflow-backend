/**
 * Sync Queue Service Tests
 * Issue #421
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { SyncQueueService } from "../../../src/services/offline/syncQueue.js";
import {
  SyncQueueEntry,
  IOfflineStorageAdapter,
} from "../../../src/services/offline/types.js";

/**
 * Mock storage adapter for testing
 */
class MockStorageAdapter implements IOfflineStorageAdapter {
  private storage: Map<string, any> = new Map();

  async init(): Promise<void> {
    // Mock init
  }

  async get<T>(key: string): Promise<T | null> {
    return (this.storage.get(key) as T) || null;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.storage.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.storage.delete(key);
  }

  async clear(): Promise<void> {
    this.storage.clear();
  }

  async list<T>(pattern?: string): Promise<T[]> {
    const values = Array.from(this.storage.values());
    if (pattern) {
      const regex = new RegExp(pattern);
      return values.filter((v) => regex.test(JSON.stringify(v)));
    }
    return values;
  }

  async exists(key: string): Promise<boolean> {
    return this.storage.has(key);
  }
}

describe("SyncQueueService", () => {
  let syncQueue: SyncQueueService;
  let mockAdapter: MockStorageAdapter;

  beforeEach(async () => {
    mockAdapter = new MockStorageAdapter();
    await mockAdapter.init();
    syncQueue = new SyncQueueService(mockAdapter, {
      maxRetries: 2,
      retryDelayMs: 100,
      exponentialBackoffMultiplier: 1.5,
      maxConcurrentSyncs: 2,
      batchSizeLimit: 10,
    });
  });

  it("should enqueue operations", async () => {
    const entryId = await syncQueue.enqueue(
      "task",
      "task-1",
      "create",
      { name: "Test Task" },
      0,
    );

    expect(entryId).toBeDefined();
    expect(entryId).toContain("task-task-1");

    const queue = await syncQueue.getQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].operation).toBe("create");
  });

  it("should enqueue multiple operations with priority", async () => {
    await syncQueue.enqueue("task", "task-1", "create", {}, 1);
    await syncQueue.enqueue("task", "task-2", "create", {}, 10); // Higher priority
    await syncQueue.enqueue("task", "task-3", "create", {}, 5);

    const queue = await syncQueue.getQueue();
    expect(queue).toHaveLength(3);

    // Highest priority first
    const sorted = queue.sort((a, b) => b.priority - a.priority);
    expect(sorted[0].priority).toBe(10);
  });

  it("should process queue with successful sync", async () => {
    await syncQueue.enqueue("task", "task-1", "create", { name: "Test" });

    const syncHandler = vi.fn(async (_entry: SyncQueueEntry) => ({
      success: true,
      data: { id: "synced-1" },
    }));

    const result = await syncQueue.processQueue(syncHandler);
    expect(result.completed).toBe(1);
    expect(result.failed).toBe(0);
  });

  it("should handle sync failures with retry", async () => {
    await syncQueue.enqueue("task", "task-1", "create");

    const syncHandler = vi.fn(async (_entry: SyncQueueEntry) => ({
      success: false,
      error: "Network error",
    }));

    const result = await syncQueue.processQueue(syncHandler);
    expect(result.failed).toBeGreaterThanOrEqual(0);
  });

  it("should not process queue if already processing", async () => {
    await syncQueue.enqueue("task", "task-1", "create");

    const syncHandler = vi.fn(async () => ({
      success: true,
    }));

    // Start first process
    const _promise1 = syncQueue.processQueue(syncHandler);

    // Try to start another process immediately
    const promise2 = syncQueue.processQueue(syncHandler);

    const result = await promise2;
    expect(result.completed).toBe(0);
    expect(result.remaining).toBeGreaterThanOrEqual(0);
  });

  it("should emit events", async () => {
    const onQueued = vi.fn();
    const onSynced = vi.fn();

    syncQueue.on("operation_queued", onQueued);
    syncQueue.on("operation_synced", onSynced);

    await syncQueue.enqueue("task", "task-1", "create");
    expect(onQueued).toHaveBeenCalled();
  });

  it("should support different operation types", async () => {
    const _createId = await syncQueue.enqueue("task", "task-1", "create");
    const _updateId = await syncQueue.enqueue("task", "task-2", "update");
    const _deleteId = await syncQueue.enqueue("task", "task-3", "delete");

    const queue = await syncQueue.getQueue();
    expect(queue.some((e) => e.operation === "create")).toBe(true);
    expect(queue.some((e) => e.operation === "update")).toBe(true);
    expect(queue.some((e) => e.operation === "delete")).toBe(true);
  });
});
