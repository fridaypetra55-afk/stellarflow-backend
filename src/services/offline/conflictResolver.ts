/**
 * Conflict Resolution Service
 * Issue #421
 *
 * Handles conflict resolution when data is modified offline and online simultaneously
 */

import { ConflictInfo, ConflictResolution } from "./types.js";
import logger from "../../config/logger.js";

/**
 * Strategies for automatic conflict resolution
 */
export enum ConflictResolutionStrategy {
  CLIENT_WINS = "client-wins",
  SERVER_WINS = "server-wins",
  MANUAL = "manual",
  MERGE = "merge",
}

/**
 * Conflict resolver with multiple strategies
 */
export class ConflictResolver {
  private strategy: ConflictResolutionStrategy;
  private mergeStrategies: Map<
    string,
    (clientData: any, serverData: any) => any
  > = new Map();

  constructor(
    strategy: ConflictResolutionStrategy = ConflictResolutionStrategy.SERVER_WINS,
  ) {
    this.strategy = strategy;
  }

  /**
   * Register custom merge strategy for a resource type
   */
  registerMergeStrategy(
    resourceType: string,
    strategy: (clientData: any, serverData: any) => any,
  ): void {
    this.mergeStrategies.set(resourceType, strategy);
    logger.debug("Registered merge strategy", { resourceType });
  }

  /**
   * Resolve conflict based on configured strategy
   */
  resolve(conflict: ConflictInfo, resourceType?: string): ConflictResolution {
    logger.debug("Resolving conflict", {
      type: conflict.type,
      strategy: this.strategy,
      resourceType,
    });

    switch (this.strategy) {
      case ConflictResolutionStrategy.CLIENT_WINS:
        return this.resolveClientWins(conflict);

      case ConflictResolutionStrategy.SERVER_WINS:
        return this.resolveServerWins(conflict);

      case ConflictResolutionStrategy.MERGE:
        return this.resolveMerge(conflict, resourceType);

      case ConflictResolutionStrategy.MANUAL:
      default:
        return this.resolveManual(conflict);
    }
  }

  /**
   * Client-wins strategy: keep client changes
   */
  private resolveClientWins(conflict: ConflictInfo): ConflictResolution {
    logger.debug("Applying client-wins strategy", {
      conflictType: conflict.type,
    });

    return {
      resolved: true,
      strategy: "client-wins",
      data: conflict.clientData,
    };
  }

  /**
   * Server-wins strategy: use server data
   */
  private resolveServerWins(conflict: ConflictInfo): ConflictResolution {
    logger.debug("Applying server-wins strategy", {
      conflictType: conflict.type,
    });

    return {
      resolved: true,
      strategy: "server-wins",
      data: conflict.serverData,
    };
  }

  /**
   * Merge strategy: attempt automatic merge
   */
  private resolveMerge(
    conflict: ConflictInfo,
    resourceType?: string,
  ): ConflictResolution {
    logger.debug("Attempting merge resolution", {
      conflictType: conflict.type,
      resourceType,
    });

    try {
      // Use custom merge strategy if available
      if (resourceType && this.mergeStrategies.has(resourceType)) {
        const customMerge = this.mergeStrategies.get(resourceType)!;
        const mergedData = customMerge(
          conflict.clientData,
          conflict.serverData,
        );

        return {
          resolved: true,
          strategy: "merge",
          data: mergedData,
        };
      }

      // Default merge: deep merge objects
      if (
        this.isObject(conflict.clientData) &&
        this.isObject(conflict.serverData)
      ) {
        const merged = this.deepMerge(conflict.serverData, conflict.clientData);

        return {
          resolved: true,
          strategy: "merge",
          data: merged,
        };
      }

      // If merge not possible, fall back to server-wins
      return this.resolveServerWins(conflict);
    } catch (error) {
      logger.error("Merge resolution failed, falling back to manual", {
        error,
      });

      return this.resolveManual(conflict);
    }
  }

  /**
   * Manual strategy: require user intervention
   */
  private resolveManual(conflict: ConflictInfo): ConflictResolution {
    logger.debug("Marking conflict for manual resolution", {
      conflictType: conflict.type,
    });

    return {
      resolved: false,
      strategy: "manual",
      requiresUserInput: true,
    };
  }

  /**
   * Detect conflict type based on versions
   */
  detectConflictType(
    clientVersion: number,
    serverVersion: number,
    isClientDeleted: boolean,
    isServerDeleted: boolean,
  ): ConflictInfo["type"] {
    if (isClientDeleted && isServerDeleted) {
      return "delete";
    }

    if (isClientDeleted || isServerDeleted) {
      return "update";
    }

    if (clientVersion !== serverVersion) {
      return "update";
    }

    return "version-mismatch";
  }

  /**
   * Create conflict from sync error
   */
  createConflict(
    type: ConflictInfo["type"],
    clientVersion: number,
    serverVersion: number,
    clientData?: any,
    serverData?: any,
  ): ConflictInfo {
    return {
      type,
      clientVersion,
      serverVersion,
      clientData,
      serverData,
    };
  }

  /**
   * Check if two values are considered equal for merge purposes
   */
  private areEqual(a: any, b: any): boolean {
    if (a === b) return true;
    if (a == null || b == null) return a === b;
    if (typeof a !== typeof b) return false;

    if (this.isObject(a) && this.isObject(b)) {
      const keysA = Object.keys(a);
      const keysB = Object.keys(b);

      if (keysA.length !== keysB.length) return false;

      return keysA.every((key) => this.areEqual(a[key], b[key]));
    }

    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return false;
      return a.every((item, index) => this.areEqual(item, b[index]));
    }

    return false;
  }

  /**
   * Deep merge two objects (server-base merge)
   */
  private deepMerge(serverData: any, clientData: any): any {
    if (!this.isObject(serverData) || !this.isObject(clientData)) {
      return clientData;
    }

    const result = { ...serverData };

    for (const key in clientData) {
      if (Object.prototype.hasOwnProperty.call(clientData, key)) {
        if (this.isObject(serverData[key]) && this.isObject(clientData[key])) {
          result[key] = this.deepMerge(serverData[key], clientData[key]);
        } else {
          result[key] = clientData[key];
        }
      }
    }

    return result;
  }

  /**
   * Check if value is a plain object
   */
  private isObject(value: any): boolean {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  /**
   * Set conflict resolution strategy
   */
  setStrategy(strategy: ConflictResolutionStrategy): void {
    this.strategy = strategy;
    logger.debug("Conflict resolution strategy changed", { strategy });
  }

  /**
   * Get current strategy
   */
  getStrategy(): ConflictResolutionStrategy {
    return this.strategy;
  }
}
