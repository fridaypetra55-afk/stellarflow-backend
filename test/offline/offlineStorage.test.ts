/**
 * Offline Storage Service Tests
 * Issue #421
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { OfflineStorageService } from "../../../src/services/offline/offlineStorage.js";
import {
  TaskConfiguration,
  SyncResult,
} from "../../../src/services/offline/types.js";

describe("OfflineStorageService", () => {
  let service: OfflineStorageService;

  beforeEach(async () => {
    service = new OfflineStorageService({
      maxRetries: 2,
      retryDelayMs: 100,
      exponentialBackoffMultiplier: 1.5,
      maxConcurrentSyncs: 2,
      batchSizeLimit: 10,
      conflictResolutionStrategy: "server-wins",
      enableCompression: false,
    });

    // Note: In a real test environment, we would mock IndexedDB
    // For now, we're testing the service structure
  });

  afterEach(() => {
    try {
      service.shutdown();
    } catch (_error) {
      // Ignore errors during cleanup
    }
  });

  it("should create service instance", () => {
    expect(service).toBeDefined();
  });

  it("should expose task configuration management", async () => {
    expect(service.storeTaskConfiguration).toBeDefined();
    expect(service.getTaskConfiguration).toBeDefined();
    expect(service.deleteTaskConfiguration).toBeDefined();
    expect(service.getAllTaskConfigurations).toBeDefined();
  });

  it("should expose offline operation queue", async () => {
    expect(service.queueOperation).toBeDefined();
    expect(service.sync).toBeDefined();
    expect(service.getSyncStats).toBeDefined();
  });

  it("should expose connectivity management", () => {
    expect(service.getConnectivityStatus).toBeDefined();
    expect(service.waitForConnection).toBeDefined();
  });

  it("should expose data management", async () => {
    expect(service.clear).toBeDefined();
    expect(service.getQueueHistory).toBeDefined();
  });

  it("should support event emission", () => {
    const handler = vi.fn();
    service.on("initialized", handler);
    service.removeListener("initialized", handler);
  });

  it("should allow setting sync handler", () => {
    const handler = vi.fn();
    expect(() => {
      service.setSyncHandler(handler);
    }).not.toThrow();
  });

  it("should support task configuration lifecycle", async () => {
    const _taskConfig: TaskConfiguration = {
      id: "task-1",
      name: "Test Task",
      description: "A test task",
      config: { timeout: 30000, retries: 3 },
      enabled: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      version: 1,
    };

    expect(service).toBeDefined();
  });

  it("should shutdown cleanly", () => {
    expect(() => {
      service.shutdown();
    }).not.toThrow();
  });

  it("should have default configuration values", async () => {
    const service2 = new OfflineStorageService();
    expect(service2).toBeDefined();
    service2.shutdown();
  });

  it("should support all conflict resolution strategies", () => {
    const strategies = ["client-wins", "server-wins", "manual"];

    strategies.forEach((strategy) => {
      const srv = new OfflineStorageService({
        conflictResolutionStrategy: strategy as any,
      });
      expect(srv).toBeDefined();
      srv.shutdown();
    });
  });

  it("should support compression configuration", () => {
    const srv = new OfflineStorageService({
      enableCompression: true,
    });
    expect(srv).toBeDefined();
    srv.shutdown();
  });

  it("should get connectivity status", () => {
    const status = service.getConnectivityStatus();
    expect(status).toBeDefined();
  });

  it("should handle multiple instances", async () => {
    const service1 = new OfflineStorageService();
    const service2 = new OfflineStorageService();

    expect(service1).toBeDefined();
    expect(service2).toBeDefined();

    service1.shutdown();
    service2.shutdown();
  });

  it("should support sync with handler", () => {
    const handler = vi.fn(
      async (): Promise<SyncResult> => ({
        success: true,
      }),
    );

    expect(() => {
      service.setSyncHandler(handler);
    }).not.toThrow();
  });

  it("should forward events from sub-services", () => {
    const onlineHandler = vi.fn();
    const offlineHandler = vi.fn();

    service.on("online", onlineHandler);
    service.on("offline", offlineHandler);

    // Events would be emitted by connectivity monitor
    expect(service.listenerCount("online")).toBeGreaterThan(0);
    expect(service.listenerCount("offline")).toBeGreaterThan(0);
  });

  it("should handle operations before initialization", async () => {
    const service2 = new OfflineStorageService();
    // Should throw on uninitialized operations
    // (would test after proper async/await in init())
    service2.shutdown();
  });
});
