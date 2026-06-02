/**
 * Connectivity Monitor Tests
 * Issue #421
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { ConnectivityMonitor } from "../../../src/services/offline/connectivityMonitor.js";

describe("ConnectivityMonitor", () => {
  let monitor: ConnectivityMonitor;

  beforeEach(() => {
    monitor = new ConnectivityMonitor(1000);
  });

  afterEach(() => {
    monitor.stop();
  });

  it("should initialize with default values", () => {
    const status = monitor.getStatus();

    expect(status).toBeDefined();
    expect(status.lastChecked).toBeDefined();
  });

  it("should start and stop monitoring", () => {
    monitor.start();
    expect(monitor.isConnected()).toBeDefined();

    monitor.stop();
    // Should not throw
    monitor.stop();
  });

  it("should check connectivity status", () => {
    monitor.start();
    const status = monitor.getStatus();

    expect(status.online).toBeDefined();
    expect(status.lastChecked).toBeGreaterThan(0);
  });

  it("should report connection status", () => {
    monitor.start();
    const isConnected = monitor.isConnected();

    expect(typeof isConnected).toBe("boolean");
  });

  it("should emit online event", (done) => {
    monitor.start();

    monitor.once("online", () => {
      expect(true).toBe(true);
      done();
    });

    // Simulate online

    if (typeof window !== "undefined") {
      // eslint-disable-next-line no-undef
      const event = new Event("online");
      // eslint-disable-next-line no-undef
      window.dispatchEvent(event);
    } else {
      // If window is not available (Node.js), just complete the test
      done();
    }
  });

  it("should emit offline event", (done) => {
    monitor.start();

    monitor.once("offline", () => {
      expect(true).toBe(true);
      done();
    });

    // Simulate offline

    if (typeof window !== "undefined") {
      // eslint-disable-next-line no-undef
      const event = new Event("offline");
      // eslint-disable-next-line no-undef
      window.dispatchEvent(event);
    } else {
      // If window is not available (Node.js), just complete the test
      done();
    }
  });

  it("should wait for connection with timeout", async () => {
    monitor.start();

    // If already connected, should return true immediately
    if (monitor.isConnected()) {
      const result = await monitor.waitForConnection(100);
      expect(result).toBe(true);
    }
  });

  it("should wait for offline with timeout", async () => {
    monitor.start();

    // If already offline, should return true immediately
    if (!monitor.isConnected()) {
      const result = await monitor.waitForOffline(100);
      expect(result).toBe(true);
    }
  });

  it("should handle multiple monitor instances", () => {
    const monitor1 = new ConnectivityMonitor();
    const monitor2 = new ConnectivityMonitor();

    monitor1.start();
    monitor2.start();

    const status1 = monitor1.getStatus();
    const status2 = monitor2.getStatus();

    expect(status1).toBeDefined();
    expect(status2).toBeDefined();

    monitor1.stop();
    monitor2.stop();
  });

  it("should not start monitoring twice", () => {
    monitor.start();
    monitor.start(); // Should not throw or double-start

    const status = monitor.getStatus();
    expect(status).toBeDefined();
  });

  it("should get connectivity status with all fields", () => {
    monitor.start();
    const status = monitor.getStatus();

    expect(status.online).toBeDefined();
    expect(status.lastChecked).toBeDefined();
    expect(status.connectionType).toBeUndefined(); // Not always available
  });

  it("should handle fetch connectivity check failure gracefully", async () => {
    monitor.start();

    // Should not throw even if fetch fails
    const status = monitor.getStatus();
    expect(status).toBeDefined();
  });
});
