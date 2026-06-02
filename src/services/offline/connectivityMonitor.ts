/**
 * Connectivity Monitor Service
 * Issue #421
 *
 * Monitors network connectivity and triggers sync when connection is restored
 */

import { ConnectivityStatus } from "./types.js";
import logger from "../../config/logger.js";
import EventEmitter from "events";

// Declare global browser APIs
declare global {
  function fetch(input: string, init?: any): Promise<any>;
  const navigator: any;
  const window: any;
}

type NodeTimer = ReturnType<typeof setInterval>;

/**
 * Monitors network connectivity and notifies of changes
 */
export class ConnectivityMonitor extends EventEmitter {
  private isOnline: boolean = true;
  private lastCheckTime: number = Date.now();
  private checkIntervalMs: number;
  private checkInterval: NodeTimer | null = null;
  private backoffMs: number = 1000;
  private maxBackoffMs: number = 30000;

  constructor(checkIntervalMs: number = 10000) {
    super();
    this.checkIntervalMs = checkIntervalMs;
  }

  /**
   * Start monitoring connectivity
   */
  start(): void {
    if (this.checkInterval) {
      logger.debug("Connectivity monitor already running");
      return;
    }

    logger.debug("Starting connectivity monitor", {
      intervalMs: this.checkIntervalMs,
    });

    // Initial check
    this.checkConnectivity();

    // Set up periodic checks
    this.checkInterval = setInterval(() => {
      this.checkConnectivity();
    }, this.checkIntervalMs);

    // Listen for online/offline events

    if (typeof window !== "undefined") {
      // eslint-disable-next-line no-undef
      window.addEventListener("online", () => this.handleOnline());
      // eslint-disable-next-line no-undef
      window.addEventListener("offline", () => this.handleOffline());
    }
  }

  /**
   * Stop monitoring
   */
  stop(): void {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
      logger.debug("Connectivity monitor stopped");
    }
  }

  /**
   * Check connectivity with fallback mechanisms
   */
  private async checkConnectivity(): Promise<void> {
    const previousStatus = this.isOnline;

    try {
      // Primary check: navigator.onLine
      const navigatorOnline = this.checkNavigatorOnline();

      // Secondary check: make a lightweight request
      const fetchOnline = await this.checkFetchConnectivity();

      this.isOnline = navigatorOnline && fetchOnline;
      this.lastCheckTime = Date.now();

      // Reset backoff on successful check
      if (this.isOnline) {
        this.backoffMs = 1000;
      }
    } catch (error) {
      logger.error("Connectivity check failed", { error });
      this.backoffMs = Math.min(this.backoffMs * 1.5, this.maxBackoffMs);
    }

    // Emit events on status change
    if (previousStatus !== this.isOnline) {
      if (this.isOnline) {
        this.handleOnline();
      } else {
        this.handleOffline();
      }
    }
  }

  /**
   * Check using navigator.onLine
   */
  private checkNavigatorOnline(): boolean {
    if (typeof navigator !== "undefined") {
      // eslint-disable-next-line no-undef
      return navigator.onLine;
    }
    return true; // Assume online in non-browser environments
  }

  /**
   * Check connectivity using fetch
   */
  private async checkFetchConnectivity(): Promise<boolean> {
    try {
      if (typeof fetch === "undefined") {
        return true; // Can't check in non-browser environment
      }

      const response = await Promise.race([
        // eslint-disable-next-line no-undef
        fetch("/api/health", {
          method: "HEAD",
          cache: "no-store",
        }),
        new Promise<any>((_, reject) =>
          setTimeout(
            () => reject(new Error("Connectivity check timeout")),
            5000,
          ),
        ),
      ]);

      return response.ok;
    } catch (error) {
      logger.debug("Fetch connectivity check failed", { error: String(error) });
      return false;
    }
  }

  /**
   * Handle online event
   */
  private handleOnline(): void {
    if (!this.isOnline) {
      this.isOnline = true;
      logger.info("Connection restored");
      this.emit("online", { timestamp: Date.now() });
    }
  }

  /**
   * Handle offline event
   */
  private handleOffline(): void {
    if (this.isOnline) {
      this.isOnline = false;
      logger.warn("Connection lost");
      this.emit("offline", { timestamp: Date.now() });
    }
  }

  /**
   * Get current connectivity status
   */
  getStatus(): ConnectivityStatus {
    return {
      online: this.isOnline,
      lastChecked: this.lastCheckTime,
      connectionType: this.getConnectionType(),
      effectiveType: this.getEffectiveType(),
      downlink: this.getDownlink(),
      rtt: this.getRTT(),
    };
  }

  /**
   * Get connection type
   */
  private getConnectionType(): string | undefined {
    // eslint-disable-next-line no-undef
    if (typeof navigator !== "undefined" && "connection" in navigator) {
      // eslint-disable-next-line no-undef
      const conn = (navigator as any).connection;
      return conn?.type;
    }
    return undefined;
  }

  /**
   * Get effective type
   */
  private getEffectiveType(): string | undefined {
    // eslint-disable-next-line no-undef
    if (typeof navigator !== "undefined" && "connection" in navigator) {
      // eslint-disable-next-line no-undef
      const conn = (navigator as any).connection;
      return conn?.effectiveType;
    }
    return undefined;
  }

  /**
   * Get downlink bandwidth
   */
  private getDownlink(): number | undefined {
    // eslint-disable-next-line no-undef
    if (typeof navigator !== "undefined" && "connection" in navigator) {
      // eslint-disable-next-line no-undef
      const conn = (navigator as any).connection;
      return conn?.downlink;
    }
    return undefined;
  }

  /**
   * Get round trip time
   */
  private getRTT(): number | undefined {
    // eslint-disable-next-line no-undef
    if (typeof navigator !== "undefined" && "connection" in navigator) {
      // eslint-disable-next-line no-undef
      const conn = (navigator as any).connection;
      return conn?.rtt;
    }
    return undefined;
  }

  /**
   * Check if online
   */
  isConnected(): boolean {
    return this.isOnline;
  }

  /**
   * Wait for connection
   */
  async waitForConnection(timeoutMs: number = 30000): Promise<boolean> {
    if (this.isOnline) {
      return true;
    }

    return new Promise((resolve) => {
      let timeoutId: NodeTimer | null = null;

      const onlineHandler = () => {
        if (timeoutId) clearTimeout(timeoutId);
        this.removeListener("online", onlineHandler);
        resolve(true);
      };

      timeoutId = setTimeout(() => {
        this.removeListener("online", onlineHandler);
        resolve(false);
      }, timeoutMs);

      this.once("online", onlineHandler);
    });
  }

  /**
   * Wait for offline
   */
  async waitForOffline(timeoutMs: number = 30000): Promise<boolean> {
    if (!this.isOnline) {
      return true;
    }

    return new Promise((resolve) => {
      let timeoutId: NodeTimer | null = null;

      const offlineHandler = () => {
        if (timeoutId) clearTimeout(timeoutId);
        this.removeListener("offline", offlineHandler);
        resolve(true);
      };

      timeoutId = setTimeout(() => {
        this.removeListener("offline", offlineHandler);
        resolve(false);
      }, timeoutMs);

      this.once("offline", offlineHandler);
    });
  }
}

// Export singleton for global usage
let monitorInstance: ConnectivityMonitor | null = null;

export function getConnectivityMonitor(): ConnectivityMonitor {
  if (!monitorInstance) {
    monitorInstance = new ConnectivityMonitor();
    monitorInstance.start();
  }
  return monitorInstance;
}
