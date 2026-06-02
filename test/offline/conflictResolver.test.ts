/**
 * Conflict Resolver Tests
 * Issue #421
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  ConflictResolver,
  ConflictResolutionStrategy,
} from "../../../src/services/offline/conflictResolver.js";
import { ConflictInfo } from "../../../src/services/offline/types.js";

describe("ConflictResolver", () => {
  let resolver: ConflictResolver;

  beforeEach(() => {
    resolver = new ConflictResolver();
  });

  it("should resolve with server-wins strategy", () => {
    resolver.setStrategy(ConflictResolutionStrategy.SERVER_WINS);

    const conflict: ConflictInfo = {
      type: "update",
      clientVersion: 1,
      serverVersion: 2,
      clientData: { name: "Client Name" },
      serverData: { name: "Server Name" },
    };

    const result = resolver.resolve(conflict);

    expect(result.resolved).toBe(true);
    expect(result.strategy).toBe("server-wins");
    expect(result.data).toEqual(conflict.serverData);
  });

  it("should resolve with client-wins strategy", () => {
    resolver.setStrategy(ConflictResolutionStrategy.CLIENT_WINS);

    const conflict: ConflictInfo = {
      type: "update",
      clientVersion: 1,
      serverVersion: 2,
      clientData: { name: "Client Name" },
      serverData: { name: "Server Name" },
    };

    const result = resolver.resolve(conflict);

    expect(result.resolved).toBe(true);
    expect(result.strategy).toBe("client-wins");
    expect(result.data).toEqual(conflict.clientData);
  });

  it("should resolve with manual strategy", () => {
    resolver.setStrategy(ConflictResolutionStrategy.MANUAL);

    const conflict: ConflictInfo = {
      type: "update",
      clientVersion: 1,
      serverVersion: 2,
      clientData: { name: "Client Name" },
      serverData: { name: "Server Name" },
    };

    const result = resolver.resolve(conflict);

    expect(result.resolved).toBe(false);
    expect(result.strategy).toBe("manual");
    expect(result.requiresUserInput).toBe(true);
  });

  it("should merge objects with merge strategy", () => {
    resolver.setStrategy(ConflictResolutionStrategy.MERGE);

    const conflict: ConflictInfo = {
      type: "update",
      clientVersion: 1,
      serverVersion: 2,
      clientData: { name: "Client", age: 30 },
      serverData: { name: "Server", email: "test@example.com" },
    };

    const result = resolver.resolve(conflict);

    expect(result.resolved).toBe(true);
    expect(result.strategy).toBe("merge");
    expect(result.data.name).toBe("Client"); // Client changes take precedence
    expect(result.data.age).toBe(30);
    expect(result.data.email).toBe("test@example.com"); // Server values preserved
  });

  it("should use custom merge strategy", () => {
    resolver.setStrategy(ConflictResolutionStrategy.MERGE);

    const customMerge = (client: any, server: any) => ({
      ...server,
      ...client,
      merged: true,
    });

    resolver.registerMergeStrategy("task", customMerge);

    const conflict: ConflictInfo = {
      type: "update",
      clientVersion: 1,
      serverVersion: 2,
      clientData: { name: "Client" },
      serverData: { name: "Server" },
    };

    const result = resolver.resolve(conflict, "task");

    expect(result.data.merged).toBe(true);
  });

  it("should detect conflict types", () => {
    const deleteType = resolver.detectConflictType(1, 2, true, true);
    expect(deleteType).toBe("delete");

    const updateType = resolver.detectConflictType(1, 2, false, false);
    expect(updateType).toBe("update");

    const mixedType = resolver.detectConflictType(1, 2, true, false);
    expect(mixedType).toBe("update");
  });

  it("should create conflict info", () => {
    const conflict = resolver.createConflict(
      "update",
      1,
      2,
      { data: "client" },
      { data: "server" },
    );

    expect(conflict.type).toBe("update");
    expect(conflict.clientVersion).toBe(1);
    expect(conflict.serverVersion).toBe(2);
    expect(conflict.clientData).toEqual({ data: "client" });
    expect(conflict.serverData).toEqual({ data: "server" });
  });

  it("should handle nested object merging", () => {
    resolver.setStrategy(ConflictResolutionStrategy.MERGE);

    const conflict: ConflictInfo = {
      type: "update",
      clientVersion: 1,
      serverVersion: 2,
      clientData: {
        user: { name: "Client", settings: { theme: "dark" } },
      },
      serverData: {
        user: {
          name: "Server",
          email: "test@example.com",
          settings: { language: "en" },
        },
      },
    };

    const result = resolver.resolve(conflict);

    expect(result.data.user.name).toBe("Client");
    expect(result.data.user.email).toBe("test@example.com");
    expect(result.data.user.settings.theme).toBe("dark");
    expect(result.data.user.settings.language).toBe("en");
  });

  it("should handle array fields during merge", () => {
    resolver.setStrategy(ConflictResolutionStrategy.MERGE);

    const conflict: ConflictInfo = {
      type: "update",
      clientVersion: 1,
      serverVersion: 2,
      clientData: { tags: ["new-tag"] },
      serverData: { tags: ["old-tag"], description: "Server" },
    };

    const result = resolver.resolve(conflict);

    // Arrays are replaced, not merged
    expect(result.data.tags).toEqual(["new-tag"]);
  });

  it("should change strategy", () => {
    expect(resolver.getStrategy()).toBe(ConflictResolutionStrategy.SERVER_WINS);

    resolver.setStrategy(ConflictResolutionStrategy.CLIENT_WINS);
    expect(resolver.getStrategy()).toBe(ConflictResolutionStrategy.CLIENT_WINS);
  });

  it("should handle null/undefined values in merge", () => {
    resolver.setStrategy(ConflictResolutionStrategy.MERGE);

    const conflict: ConflictInfo = {
      type: "update",
      clientVersion: 1,
      serverVersion: 2,
      clientData: { field: undefined },
      serverData: { field: "value" },
    };

    const result = resolver.resolve(conflict);
    expect(result.resolved).toBe(true);
  });
});
