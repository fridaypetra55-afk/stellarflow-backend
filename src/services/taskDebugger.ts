/**
 * TaskDebugger Service – Issue #422
 *
 * Captures execution traces for task runs and exposes a step-through debugger
 * interface that highlights which condition or contract target failed.
 *
 * Core concepts:
 *  - ExecutionTrace: a full record of one task run (steps, inputs, outputs, failures)
 *  - TraceStep:      a single step within an execution path
 *  - FailureDetail:  structured info about what condition / contract failed and why
 */

import prisma from "../lib/prisma.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export type StepStatus =
  | "PENDING"
  | "RUNNING"
  | "PASSED"
  | "FAILED"
  | "SKIPPED";
export type TraceStatus = "RUNNING" | "PASSED" | "FAILED" | "PARTIAL";
export type FailureKind =
  | "CONDITION"
  | "CONTRACT"
  | "RUNTIME"
  | "TIMEOUT"
  | "ASSERTION";

export interface FailureDetail {
  kind: FailureKind;
  /** Human-readable description of the failure */
  message: string;
  /** The expression or contract clause that failed, if applicable */
  expression?: string;
  /** Actual value observed */
  actual?: unknown;
  /** Expected value or threshold */
  expected?: unknown;
  /** Stack trace for RUNTIME failures */
  stack?: string;
}

export interface TraceStep {
  stepIndex: number;
  name: string;
  status: StepStatus;
  startedAt: Date;
  finishedAt?: Date;
  durationMs?: number;
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
  failure?: FailureDetail;
}

export interface ExecutionTrace {
  id: string;
  taskName: string;
  status: TraceStatus;
  startedAt: Date;
  finishedAt?: Date;
  totalDurationMs?: number;
  steps: TraceStep[];
  /** Index of the first step that failed (-1 if none) */
  failedAtStep: number;
  /** Contextual metadata (task version, triggeredBy, etc.) */
  meta?: Record<string, unknown>;
}

// ─── DB row types ─────────────────────────────────────────────────────────────

interface RawTraceRow {
  id: string;
  task_name: string;
  status: string;
  started_at: Date;
  finished_at: Date | null;
  total_duration_ms: number | null;
  steps: unknown; // JSON
  failed_at_step: number;
  meta: unknown | null; // JSON
  created_at: Date;
  updated_at: Date;
}

// ─── Service ──────────────────────────────────────────────────────────────────

export class TaskDebuggerService {
  private schemaReadyPromise: Promise<void> | null = null;

  /** Ensure the backing table exists (idempotent). */
  private ensureSchema(): Promise<void> {
    if (!this.schemaReadyPromise) {
      this.schemaReadyPromise = prisma
        .$executeRawUnsafe(
          `
          CREATE TABLE IF NOT EXISTS task_execution_traces (
            id              VARCHAR(36)   PRIMARY KEY,
            task_name       VARCHAR(200)  NOT NULL,
            status          VARCHAR(20)   NOT NULL DEFAULT 'RUNNING',
            started_at      TIMESTAMP(3)  NOT NULL,
            finished_at     TIMESTAMP(3)  NULL,
            total_duration_ms BIGINT      NULL,
            steps           JSONB         NOT NULL DEFAULT '[]',
            failed_at_step  INTEGER       NOT NULL DEFAULT -1,
            meta            JSONB         NULL,
            created_at      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP
          );

          CREATE INDEX IF NOT EXISTS idx_tet_task_name
            ON task_execution_traces (task_name, started_at DESC);

          CREATE INDEX IF NOT EXISTS idx_tet_status
            ON task_execution_traces (status, started_at DESC);

          CREATE INDEX IF NOT EXISTS idx_tet_failed
            ON task_execution_traces (task_name, failed_at_step)
            WHERE failed_at_step >= 0;
        `,
        )
        .then(() => undefined);
    }
    return this.schemaReadyPromise as Promise<void>;
  }

  // ─── Write helpers ──────────────────────────────────────────────────────────

  /**
   * Start a new execution trace.
   * Returns the trace ID (UUID) that callers use to append steps and close.
   */
  async startTrace(
    traceId: string,
    taskName: string,
    meta?: Record<string, unknown>,
  ): Promise<string> {
    await this.ensureSchema();
    const now = new Date();
    await prisma.$executeRaw`
      INSERT INTO task_execution_traces
        (id, task_name, status, started_at, steps, failed_at_step, meta)
      VALUES
        (${traceId}, ${taskName}, 'RUNNING', ${now}, '[]'::jsonb, -1,
         ${meta ? JSON.stringify(meta) : null}::jsonb)
    `;
    return traceId;
  }

  /**
   * Append a completed step to a running trace.
   * For failed steps the step's `failure` field must be populated.
   */
  async appendStep(traceId: string, step: TraceStep): Promise<void> {
    await this.ensureSchema();
    const stepJson = JSON.stringify(step);
    const failedAtStep = step.status === "FAILED" ? step.stepIndex : -2; // -2 = "don't overwrite"

    // Atomically push the step into the JSONB array.
    // Only update failed_at_step when this step failed AND the trace doesn't
    // already record an earlier failure.
    await prisma.$executeRaw`
      UPDATE task_execution_traces
      SET
        steps           = steps || ${stepJson}::jsonb,
        failed_at_step  = CASE
                            WHEN ${failedAtStep} >= 0
                             AND failed_at_step   < 0
                            THEN ${step.stepIndex}
                            ELSE failed_at_step
                          END,
        updated_at      = CURRENT_TIMESTAMP
      WHERE id = ${traceId}
    `;
  }

  /**
   * Mark a trace as finished (PASSED / FAILED / PARTIAL).
   */
  async finishTrace(
    traceId: string,
    status: Exclude<TraceStatus, "RUNNING">,
    finishedAt?: Date,
  ): Promise<void> {
    await this.ensureSchema();
    const finishedDate = finishedAt ?? new Date();

    await prisma.$executeRaw`
      UPDATE task_execution_traces
      SET
        status            = ${status},
        finished_at       = ${finishedDate},
        total_duration_ms = EXTRACT(EPOCH FROM (${finishedDate} - started_at)) * 1000,
        updated_at        = CURRENT_TIMESTAMP
      WHERE id = ${traceId}
    `;
  }

  // ─── Read helpers ───────────────────────────────────────────────────────────

  /** Get a single trace by ID. */
  async getTrace(traceId: string): Promise<ExecutionTrace | null> {
    await this.ensureSchema();
    const rows = await prisma.$queryRaw<RawTraceRow[]>`
      SELECT * FROM task_execution_traces WHERE id = ${traceId} LIMIT 1
    `;
    if (!rows[0]) return null;
    return this.mapRow(rows[0]);
  }

  /**
   * Get the most recent traces for a task, optionally filtered by status.
   * Results are ordered newest-first.
   */
  async getTraces(opts: {
    taskName?: string;
    status?: TraceStatus;
    limit?: number;
    offset?: number;
  }): Promise<ExecutionTrace[]> {
    await this.ensureSchema();

    const limit = Math.min(opts.limit ?? 20, 100);
    const offset = opts.offset ?? 0;

    let rows: RawTraceRow[];

    if (opts.taskName && opts.status) {
      rows = await prisma.$queryRaw<RawTraceRow[]>`
        SELECT * FROM task_execution_traces
        WHERE task_name = ${opts.taskName}
          AND status    = ${opts.status}
        ORDER BY started_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
    } else if (opts.taskName) {
      rows = await prisma.$queryRaw<RawTraceRow[]>`
        SELECT * FROM task_execution_traces
        WHERE task_name = ${opts.taskName}
        ORDER BY started_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
    } else if (opts.status) {
      rows = await prisma.$queryRaw<RawTraceRow[]>`
        SELECT * FROM task_execution_traces
        WHERE status = ${opts.status}
        ORDER BY started_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
    } else {
      rows = await prisma.$queryRaw<RawTraceRow[]>`
        SELECT * FROM task_execution_traces
        ORDER BY started_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
    }

    return rows.map((r) => this.mapRow(r));
  }

  /**
   * Analyse a trace and return a structured failure report.
   * Returns null if the trace has no failure.
   */
  async analyseFailure(traceId: string): Promise<{
    trace: ExecutionTrace;
    failedStep: TraceStep | null;
    failureDetail: FailureDetail | null;
    precedingSteps: TraceStep[];
  } | null> {
    const trace = await this.getTrace(traceId);
    if (!trace || trace.failedAtStep < 0) return null;

    const failedStep = trace.steps[trace.failedAtStep] ?? null;
    const failureDetail = failedStep?.failure ?? null;
    const precedingSteps = trace.steps.slice(0, trace.failedAtStep);

    return { trace, failedStep, failureDetail, precedingSteps };
  }

  /**
   * Return a page of failed traces across all tasks, sorted by recency.
   */
  async getFailedTraces(limit = 20, offset = 0): Promise<ExecutionTrace[]> {
    await this.ensureSchema();
    limit = Math.min(limit, 100);
    const rows = await prisma.$queryRaw<RawTraceRow[]>`
      SELECT * FROM task_execution_traces
      WHERE status = 'FAILED'
      ORDER BY started_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;
    return rows.map((r) => this.mapRow(r));
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  private mapRow(row: RawTraceRow): ExecutionTrace {
    const steps: TraceStep[] = Array.isArray(row.steps)
      ? (row.steps as TraceStep[])
      : (JSON.parse(row.steps as string) as TraceStep[]);

    return {
      id: row.id,
      taskName: row.task_name,
      status: row.status as TraceStatus,
      startedAt: new Date(row.started_at),
      finishedAt: row.finished_at ? new Date(row.finished_at) : undefined,
      totalDurationMs: row.total_duration_ms ?? undefined,
      steps,
      failedAtStep: row.failed_at_step,
      meta: row.meta ? (row.meta as Record<string, unknown>) : undefined,
    };
  }
}

export const taskDebuggerService = new TaskDebuggerService();
