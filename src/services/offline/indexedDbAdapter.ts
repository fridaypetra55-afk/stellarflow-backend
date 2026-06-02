/**
 * IndexedDB Adapter
 * Issue #421
 *
 * Provides abstraction layer for IndexedDB operations with fault tolerance
 */

import { IOfflineStorageAdapter } from "./types.js";
import logger from "../../config/logger.js";

// Declare global browser APIs
declare global {
  const indexedDB: any;
}

type IDBDatabase = any;
type IDBOpenDBRequest = any;

/**
 * IndexedDB-based offline storage adapter
 * Provides reliable, fault-tolerant access to browser's IndexedDB
 */
export class IndexedDBAdapter implements IOfflineStorageAdapter {
  private dbName: string = "stellarflow-offline";
  private version: number = 1;
  private db: IDBDatabase | null = null;
  private storeName: string = "offline-store";
  private metadataStoreName: string = "store-metadata";

  /**
   * Initialize IndexedDB connection
   */
  async init(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.isIndexedDBSupported()) {
        reject(new Error("IndexedDB is not supported in this environment"));
        return;
      }

      // eslint-disable-next-line no-undef
      const request = indexedDB.open(this.dbName, this.version);

      request.onerror = () => {
        logger.error("IndexedDB open error", { error: request.error });
        reject(request.error);
      };

      request.onsuccess = () => {
        this.db = request.result;
        logger.debug("IndexedDB initialized successfully");
        resolve();
      };

      request.onupgradeneeded = (event: any) => {
        const db = event.target.result;

        // Create main object store
        if (!db.objectStoreNames.contains(this.storeName)) {
          const store = db.createObjectStore(this.storeName, { keyPath: "id" });
          store.createIndex("timestamp", "timestamp", { unique: false });
          store.createIndex("status", "status", { unique: false });
          logger.debug("Created IndexedDB object store", {
            storeName: this.storeName,
          });
        }

        // Create metadata store
        if (!db.objectStoreNames.contains(this.metadataStoreName)) {
          db.createObjectStore(this.metadataStoreName, { keyPath: "key" });
          logger.debug("Created metadata store", {
            storeName: this.metadataStoreName,
          });
        }
      };
    });
  }

  /**
   * Get a value from IndexedDB
   */
  async get<T>(key: string): Promise<T | null> {
    if (!this.db) {
      throw new Error("IndexedDB not initialized");
    }

    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db!.transaction([this.storeName], "readonly");
        const store = transaction.objectStore(this.storeName);
        const request = store.get(key);

        request.onerror = () => {
          logger.error("IndexedDB get error", { key, error: request.error });
          reject(request.error);
        };

        request.onsuccess = () => {
          resolve(request.result ? request.result.data : null);
        };
      } catch (error) {
        logger.error("IndexedDB get exception", { key, error });
        reject(error);
      }
    });
  }

  /**
   * Set a value in IndexedDB
   */
  async set<T>(key: string, value: T): Promise<void> {
    if (!this.db) {
      throw new Error("IndexedDB not initialized");
    }

    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db!.transaction([this.storeName], "readwrite");
        const store = transaction.objectStore(this.storeName);

        const entry = {
          id: key,
          data: value,
          timestamp: Date.now(),
        };

        const request = store.put(entry);

        request.onerror = () => {
          logger.error("IndexedDB set error", { key, error: request.error });
          reject(request.error);
        };

        request.onsuccess = () => {
          resolve();
        };
      } catch (error) {
        logger.error("IndexedDB set exception", { key, error });
        reject(error);
      }
    });
  }

  /**
   * Delete a value from IndexedDB
   */
  async delete(key: string): Promise<void> {
    if (!this.db) {
      throw new Error("IndexedDB not initialized");
    }

    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db!.transaction([this.storeName], "readwrite");
        const store = transaction.objectStore(this.storeName);
        const request = store.delete(key);

        request.onerror = () => {
          logger.error("IndexedDB delete error", { key, error: request.error });
          reject(request.error);
        };

        request.onsuccess = () => {
          resolve();
        };
      } catch (error) {
        logger.error("IndexedDB delete exception", { key, error });
        reject(error);
      }
    });
  }

  /**
   * Clear all data from IndexedDB
   */
  async clear(): Promise<void> {
    if (!this.db) {
      throw new Error("IndexedDB not initialized");
    }

    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db!.transaction([this.storeName], "readwrite");
        const store = transaction.objectStore(this.storeName);
        const request = store.clear();

        request.onerror = () => {
          logger.error("IndexedDB clear error", { error: request.error });
          reject(request.error);
        };

        request.onsuccess = () => {
          logger.debug("IndexedDB cleared successfully");
          resolve();
        };
      } catch (error) {
        logger.error("IndexedDB clear exception", { error });
        reject(error);
      }
    });
  }

  /**
   * List all values matching pattern
   */
  async list<T>(pattern?: string): Promise<T[]> {
    if (!this.db) {
      throw new Error("IndexedDB not initialized");
    }

    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db!.transaction([this.storeName], "readonly");
        const store = transaction.objectStore(this.storeName);
        const request = store.getAll();

        request.onerror = () => {
          logger.error("IndexedDB list error", {
            pattern,
            error: request.error,
          });
          reject(request.error);
        };

        request.onsuccess = () => {
          let results = request.result.map((entry: any) => entry.data);

          if (pattern) {
            const regex = new RegExp(pattern);
            results = results.filter((item: any) => {
              if (typeof item === "object" && item.id) {
                return regex.test(item.id);
              }
              return true;
            });
          }

          resolve(results);
        };
      } catch (error) {
        logger.error("IndexedDB list exception", { pattern, error });
        reject(error);
      }
    });
  }

  /**
   * Check if key exists in IndexedDB
   */
  async exists(key: string): Promise<boolean> {
    if (!this.db) {
      throw new Error("IndexedDB not initialized");
    }

    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db!.transaction([this.storeName], "readonly");
        const store = transaction.objectStore(this.storeName);
        const request = store.getKey(key);

        request.onerror = () => {
          logger.error("IndexedDB exists check error", {
            key,
            error: request.error,
          });
          reject(request.error);
        };

        request.onsuccess = () => {
          resolve(request.result !== undefined);
        };
      } catch (error) {
        logger.error("IndexedDB exists check exception", { key, error });
        reject(error);
      }
    });
  }

  /**
   * Get all entries with specific status
   */
  async getByStatus(status: string): Promise<any[]> {
    if (!this.db) {
      throw new Error("IndexedDB not initialized");
    }

    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db!.transaction([this.storeName], "readonly");
        const store = transaction.objectStore(this.storeName);
        const index = store.index("status");
        const request = index.getAll(status);

        request.onerror = () => {
          logger.error("IndexedDB getByStatus error", {
            status,
            error: request.error,
          });
          reject(request.error);
        };

        request.onsuccess = () => {
          resolve(request.result.map((entry: any) => entry.data));
        };
      } catch (error) {
        logger.error("IndexedDB getByStatus exception", { status, error });
        reject(error);
      }
    });
  }

  /**
   * Store metadata
   */
  async setMetadata(key: string, value: any): Promise<void> {
    if (!this.db) {
      throw new Error("IndexedDB not initialized");
    }

    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db!.transaction(
          [this.metadataStoreName],
          "readwrite",
        );
        const store = transaction.objectStore(this.metadataStoreName);
        const request = store.put({ key, value, timestamp: Date.now() });

        request.onerror = () => {
          logger.error("IndexedDB setMetadata error", {
            key,
            error: request.error,
          });
          reject(request.error);
        };

        request.onsuccess = () => {
          resolve();
        };
      } catch (error) {
        logger.error("IndexedDB setMetadata exception", { key, error });
        reject(error);
      }
    });
  }

  /**
   * Get metadata
   */
  async getMetadata(key: string): Promise<any> {
    if (!this.db) {
      throw new Error("IndexedDB not initialized");
    }

    return new Promise((resolve, reject) => {
      try {
        const transaction = this.db!.transaction(
          [this.metadataStoreName],
          "readonly",
        );
        const store = transaction.objectStore(this.metadataStoreName);
        const request = store.get(key);

        request.onerror = () => {
          logger.error("IndexedDB getMetadata error", {
            key,
            error: request.error,
          });
          reject(request.error);
        };

        request.onsuccess = () => {
          resolve(request.result ? request.result.value : null);
        };
      } catch (error) {
        logger.error("IndexedDB getMetadata exception", { key, error });
        reject(error);
      }
    });
  }

  /**
   * Check if IndexedDB is supported
   */
  private isIndexedDBSupported(): boolean {
    return typeof indexedDB !== "undefined";
  }

  /**
   * Close database connection
   */
  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

// Export singleton instance for frontend client usage
let adapterInstance: IndexedDBAdapter | null = null;

export async function getIndexedDBAdapter(): Promise<IndexedDBAdapter> {
  if (!adapterInstance) {
    adapterInstance = new IndexedDBAdapter();
    await adapterInstance.init();
  }
  return adapterInstance;
}
