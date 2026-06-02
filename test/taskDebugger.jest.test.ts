/**
 * TaskDebugger Service Tests – Issue #422
 *
 * Tests the core execution trace logic without a real database by replacing
 * the Prisma client with an in-memory store.
 */

import { jest } from "@jest/globals";

// ─── In-memory store ──────────────────────────────────────────────────────────

interface StoreRow {
  id: string;
  task_name: string;
  status: string;
  started_at: Date;
  finished_at: Date | null;
  total_duration_ms: number | null;
  steps: unknown[];
  failed_at_step: number;
  meta: unknown | null;
  created_at: Date;
  updated_at: Date;
}

const store = new Map<string, StoreRow>();

// ─── Prisma mock ──────────────────────────────────────────────────────────────

jest.mock("../src/lib/prisma.js", () => {
  return {
    default: {
      $executeRawUnsafe: jest.fn().mockResolvedValue(undefined),
      $executeRaw: jest
        .fn()
        .mockImplementation(
          async (strings: TemplateStringsArray, ...values: unknown[]) => {
            const sql = strings.join("?").trim();

            if (sql.includes("INSERT INTO task_execution_traces")) {
              const [id, taskName, , startedAt, , , meta] = values as [
                string,
                string,
                string,
                Date,
                string,
                number,
                string | null,
              ];
              store.set(id, {
                id,
                task_name: taskName,
                status: "RUNNING",
                started_at: startedAt,
                finished_at: null,
                total_duration_ms: null,
                steps: [],
                failed_at_step: -1,
                meta: meta ? JSON.parse(meta) : null,
                created_at: new Date(),
                updated_at: new Date(),
              });
              return 1;
            }

            if (sql.includes("steps = steps ||")) {
              // appendStep
              const [stepJson, failedAtStep, stepIndex, traceId] = values as [
                string,
                number,
                number,
                string,
              ];
              const row = store.get(traceId);
              if (row) {
                const step = JSON.parse(stepJson);
                (row.steps as unknown[]).push(step);
                if (failedAtStep >= 0 && row.failed_at_step < 0) {
                  row.failed_at_step = stepIndex;
                }
                row.updated_at = new Date();
              }
              return 1;
            }

            if (sql.includes("status") && sql.includes("finished_at")) {
              // finishTrace
              const [status, finishedAt, traceId] = values as [
                string,
                Date,
                string,
              ];
              const row = store.get(traceId);
              if (row) {
                row.status = status;
                row.finished_at = finishedAt;
                row.total_duration_ms =
                  finishedAt.getTime() - row.started_at.getTime();
                row.updated_at = new Date();
              }
              return 1;
            }

            return 1;
          },
        ),
      $queryRaw: jest
        .fn()
        .mockImplementation(
          async (strings: TemplateStringsArray, ...values: unknown[]) => {
            const sql = strings.join("?").trim();

            if (sql.includes("WHERE id =") && sql.includes("LIMIT 1")) {
              const id = values[0] as string;
              const row = store.get(id);
              return row ? [row] : [];
            }

            if (sql.includes("status = 'FAILED'")) {
              const limit = (values[0] as number) ?? 20;
              const offset = (values[1] as number) ?? 0;
              return [...store.values()]
                .filter((r) => r.status === "FAILED")
                .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())
                .slice(offset, offset + limit);
            }

            // Generic list query
            const limit = (values[values.length - 2] as number) ?? 20;
            const offset = (values[values.length - 1] as number) ?? 0;
            return [...store.values()]
              .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())
              .slice(offset, offset + limit);
          },
        ),
    },
  };
});

// ─── Import after mocking ─────────────────────────────────────────────────────

import { TaskDebuggerService } from "../src/services/taskDebugger.js";
import type { TraceStep, FailureDetail } from "../src/services/taskDebugger.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeId() {
  return `trace-${Math.random().toString(36).slice(2, 10)}`;
}

function makeStep(
  index: number,
  name: string,
  status: TraceStep["status"],
  failure?: FailureDetail,
): TraceStep {
  const now = new Date();
  return {
    stepIndex: index,
    name,
    status,
    startedAt: now,
    finishedAt: new Date(now.getTime() + 50),
    durationMs: 50,
    inputs: { value: index },
    outputs: status === "PASSED" ? { result: "ok" } : undefined,
    failure,
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("TaskDebuggerService", () => {
  let svc: TaskDebuggerService;

  beforeEach(() => {
    store.clear();
    svc = new TaskDebuggerService();
    // Reset schemaReadyPromise so ensureSchema runs fresh
    (svc as unknown as { schemaReadyPromise: null }).schemaReadyPromise = null;
  });

  // ─── startTrace ─────────────────────────────────────────────────────────

  describe("startTrace", () => {
    it("returns the trace ID it was given", async () => {
      const id = makeId();
      const result = await svc.startTrace(id, "price-submit", { env: "test" });
      expect(result).toBe(id);
    });

    it("stores the trace with RUNNING status", async () => {
      const id = makeId();
      await svc.startTrace(id, "oracle-sync");
      const trace = await svc.getTrace(id);
      expect(trace).not.toBeNull();
      expect(trace!.status).toBe("RUNNING");
      expect(trace!.taskName).toBe("oracle-sync");
      expect(trace!.steps).toHaveLength(0);
      expect(trace!.failedAtStep).toBe(-1);
    });

    it("persists optional meta", async () => {
      const id = makeId();
      await svc.startTrace(id, "my-task", { version: "1.2.3", user: "admin" });
      const trace = await svc.getTrace(id);
      expect(trace!.meta).toEqual({ version: "1.2.3", user: "admin" });
    });
  });

  // ─── appendStep ─────────────────────────────────────────────────────────

  describe("appendStep", () => {
    it("appends a PASSED step without setting failedAtStep", async () => {
      const id = makeId();
      await svc.startTrace(id, "t");
      await svc.appendStep(id, makeStep(0, "validate-input", "PASSED"));
      const trace = await svc.getTrace(id);
      expect(trace!.steps).toHaveLength(1);
      expect(trace!.steps[0]!.status).toBe("PASSED");
      expect(trace!.failedAtStep).toBe(-1);
    });

    it("sets failedAtStep to the step's index on a FAILED step", async () => {
      const id = makeId();
      await svc.startTrace(id, "t");
      await svc.appendStep(id, makeStep(0, "fetch-rate", "PASSED"));
      await svc.appendStep(
        id,
        makeStep(1, "contract-check", "FAILED", {
          kind: "CONTRACT",
          message: "Rate deviation exceeds 5%",
          expression: "Math.abs(delta / baseline) <= 0.05",
          actual: 0.08,
          expected: 0.05,
        }),
      );
      const trace = await svc.getTrace(id);
      expect(trace!.failedAtStep).toBe(1);
      expect(trace!.steps[1]!.failure!.kind).toBe("CONTRACT");
    });

    it("does not overwrite failedAtStep if a later step also fails", async () => {
      const id = makeId();
      await svc.startTrace(id, "t");
      await svc.appendStep(
        id,
        makeStep(0, "step-a", "FAILED", { kind: "CONDITION", message: "a" }),
      );
      await svc.appendStep(
        id,
        makeStep(1, "step-b", "FAILED", { kind: "RUNTIME", message: "b" }),
      );
      const trace = await svc.getTrace(id);
      // First failure wins
      expect(trace!.failedAtStep).toBe(0);
    });
  });

  // ─── finishTrace ────────────────────────────────────────────────────────

  describe("finishTrace", () => {
    it("marks a trace PASSED", async () => {
      const id = makeId();
      await svc.startTrace(id, "t");
      await svc.appendStep(id, makeStep(0, "step", "PASSED"));
      await svc.finishTrace(id, "PASSED");
      const trace = await svc.getTrace(id);
      expect(trace!.status).toBe("PASSED");
      expect(trace!.finishedAt).toBeDefined();
    });

    it("marks a trace FAILED with a duration", async () => {
      const id = makeId();
      const start = new Date(Date.now() - 200);
      const finish = new Date();
      await svc.startTrace(id, "t");
      // Manually adjust started_at in store for duration check
      store.get(id)!.started_at = start;
      await svc.finishTrace(id, "FAILED", finish);
      const trace = await svc.getTrace(id);
      expect(trace!.status).toBe("FAILED");
      expect(trace!.totalDurationMs).toBeGreaterThan(0);
    });
  });

  // ─── getTrace ───────────────────────────────────────────────────────────

  describe("getTrace", () => {
    it("returns null for unknown IDs", async () => {
      const trace = await svc.getTrace("non-existent-id");
      expect(trace).toBeNull();
    });
  });

  // ─── getTraces ──────────────────────────────────────────────────────────

  describe("getTraces", () => {
    it("returns all traces when no filter is provided", async () => {
      const ids = [makeId(), makeId(), makeId()];
      for (const id of ids) await svc.startTrace(id, "task-x");
      const traces = await svc.getTraces({});
      expect(traces.length).toBeGreaterThanOrEqual(3);
    });
  });

  // ─── getFailedTraces ────────────────────────────────────────────────────

  describe("getFailedTraces", () => {
    it("returns only FAILED traces", async () => {
      const idA = makeId();
      const idB = makeId();
      await svc.startTrace(idA, "task-fail");
      await svc.startTrace(idB, "task-pass");
      await svc.finishTrace(idA, "FAILED");
      await svc.finishTrace(idB, "PASSED");

      const failed = await svc.getFailedTraces();
      const ids = failed.map((t) => t.id);
      expect(ids).toContain(idA);
      expect(ids).not.toContain(idB);
    });
  });

  // ─── analyseFailure ─────────────────────────────────────────────────────

  describe("analyseFailure", () => {
    it("returns null for a trace with no failure", async () => {
      const id = makeId();
      await svc.startTrace(id, "t");
      await svc.finishTrace(id, "PASSED");
      expect(await svc.analyseFailure(id)).toBeNull();
    });

    it("returns null for a non-existent trace", async () => {
      expect(await svc.analyseFailure("ghost")).toBeNull();
    });

    it("returns the failed step and all preceding steps", async () => {
      const id = makeId();
      await svc.startTrace(id, "price-oracle");

      const steps: TraceStep[] = [
        makeStep(0, "fetch-market-data", "PASSED"),
        makeStep(1, "validate-rate", "PASSED"),
        makeStep(2, "check-contract", "FAILED", {
          kind: "CONTRACT",
          message: "Target contract condition not met",
          expression: "rate >= minThreshold",
          actual: 1450,
          expected: 1500,
        }),
      ];

      for (const s of steps) await svc.appendStep(id, s);
      await svc.finishTrace(id, "FAILED");

      const analysis = await svc.analyseFailure(id);
      expect(analysis).not.toBeNull();
      expect(analysis!.failedStep!.name).toBe("check-contract");
      expect(analysis!.failureDetail!.kind).toBe("CONTRACT");
      expect(analysis!.failureDetail!.actual).toBe(1450);
      expect(analysis!.precedingSteps).toHaveLength(2);
      expect(analysis!.precedingSteps[0]!.name).toBe("fetch-market-data");
      expect(analysis!.precedingSteps[1]!.name).toBe("validate-rate");
    });

    it("highlights CONDITION failures correctly", async () => {
      const id = makeId();
      await svc.startTrace(id, "sanity-check");
      await svc.appendStep(
        id,
        makeStep(0, "threshold-guard", "FAILED", {
          kind: "CONDITION",
          message: "Price spike detected",
          expression: "Math.abs(changePct) < 0.1",
          actual: 0.15,
          expected: 0.1,
        }),
      );
      await svc.finishTrace(id, "FAILED");

      const analysis = await svc.analyseFailure(id);
      expect(analysis!.failureDetail!.kind).toBe("CONDITION");
      expect(analysis!.precedingSteps).toHaveLength(0);
    });
  });
});
