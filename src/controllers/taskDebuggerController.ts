/**
 * TaskDebugger Controller – Issue #422
 *
 * Handles requests for the task execution debugger API.
 *
 * Endpoints:
 *   GET  /api/v1/debug/traces              – list traces (optionally filtered)
 *   GET  /api/v1/debug/traces/failed       – list failed traces
 *   GET  /api/v1/debug/traces/:traceId     – get a single trace
 *   GET  /api/v1/debug/traces/:traceId/analyse – full failure analysis with step highlight
 */

import { Request, Response } from "express";
import { sendApiError } from "../lib/apiError.js";
import { taskDebuggerService, TraceStatus } from "../services/taskDebugger.js";

const VALID_STATUSES: TraceStatus[] = [
  "RUNNING",
  "PASSED",
  "FAILED",
  "PARTIAL",
];

/**
 * GET /api/v1/debug/traces
 *
 * @swagger
 * /api/v1/debug/traces:
 *   get:
 *     tags:
 *       - Debug
 *     summary: List execution traces
 *     description: Returns a paginated list of task execution traces, optionally filtered by task name or status.
 *     parameters:
 *       - in: query
 *         name: taskName
 *         schema: { type: string }
 *         description: Filter by task name
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [RUNNING, PASSED, FAILED, PARTIAL]
 *         description: Filter by trace status
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *       - in: query
 *         name: offset
 *         schema: { type: integer, minimum: 0, default: 0 }
 *     responses:
 *       '200':
 *         description: Trace list
 *       '400':
 *         description: Invalid parameters
 *       '500':
 *         description: Server error
 */
export async function listTraces(req: Request, res: Response): Promise<void> {
  try {
    const { taskName, status, limit: limitQ, offset: offsetQ } = req.query;

    if (status && !VALID_STATUSES.includes(status as TraceStatus)) {
      sendApiError(
        res,
        400,
        "BAD_REQUEST",
        `Invalid status. Valid values: ${VALID_STATUSES.join(", ")}`,
      );
      return;
    }

    const limit = limitQ
      ? Math.min(parseInt(limitQ as string, 10) || 20, 100)
      : 20;
    const offset = offsetQ
      ? Math.max(parseInt(offsetQ as string, 10) || 0, 0)
      : 0;

    const traces = await taskDebuggerService.getTraces({
      ...(typeof taskName === "string" && { taskName }),
      ...(status && { status: status as TraceStatus }),
      limit,
      offset,
    });

    res.json({
      success: true,
      data: { traces, count: traces.length, limit, offset },
    });
  } catch (err) {
    console.error("[TaskDebuggerController] listTraces error:", err);
    sendApiError(res, 500, "INTERNAL_SERVER_ERROR");
  }
}

/**
 * GET /api/v1/debug/traces/failed
 *
 * @swagger
 * /api/v1/debug/traces/failed:
 *   get:
 *     tags:
 *       - Debug
 *     summary: List failed execution traces
 *     description: Returns the most recent failed traces across all tasks.
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *       - in: query
 *         name: offset
 *         schema: { type: integer, minimum: 0, default: 0 }
 *     responses:
 *       '200':
 *         description: Failed trace list
 *       '500':
 *         description: Server error
 */
export async function listFailedTraces(
  req: Request,
  res: Response,
): Promise<void> {
  try {
    const { limit: limitQ, offset: offsetQ } = req.query;
    const limit = limitQ
      ? Math.min(parseInt(limitQ as string, 10) || 20, 100)
      : 20;
    const offset = offsetQ
      ? Math.max(parseInt(offsetQ as string, 10) || 0, 0)
      : 0;

    const traces = await taskDebuggerService.getFailedTraces(limit, offset);
    res.json({
      success: true,
      data: { traces, count: traces.length, limit, offset },
    });
  } catch (err) {
    console.error("[TaskDebuggerController] listFailedTraces error:", err);
    sendApiError(res, 500, "INTERNAL_SERVER_ERROR");
  }
}

/**
 * GET /api/v1/debug/traces/:traceId
 *
 * @swagger
 * /api/v1/debug/traces/{traceId}:
 *   get:
 *     tags:
 *       - Debug
 *     summary: Get a single execution trace
 *     description: Returns the full trace including all steps and failure details.
 *     parameters:
 *       - in: path
 *         name: traceId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       '200':
 *         description: Execution trace
 *       '404':
 *         description: Trace not found
 *       '500':
 *         description: Server error
 */
export async function getTrace(req: Request, res: Response): Promise<void> {
  try {
    const { traceId } = req.params;
    if (!traceId || typeof traceId !== "string") {
      sendApiError(res, 400, "BAD_REQUEST", "traceId is required");
      return;
    }

    const trace = await taskDebuggerService.getTrace(traceId);
    if (!trace) {
      sendApiError(res, 404, "NOT_FOUND", `Trace ${traceId} not found`);
      return;
    }

    res.json({ success: true, data: trace });
  } catch (err) {
    console.error("[TaskDebuggerController] getTrace error:", err);
    sendApiError(res, 500, "INTERNAL_SERVER_ERROR");
  }
}

/**
 * GET /api/v1/debug/traces/:traceId/analyse
 *
 * @swagger
 * /api/v1/debug/traces/{traceId}/analyse:
 *   get:
 *     tags:
 *       - Debug
 *     summary: Analyse a failed trace
 *     description: >
 *       Returns a structured failure analysis: the full trace, the step that failed
 *       (with highlighted condition/contract failure details), and all preceding
 *       steps so clients can visually step through the execution path.
 *     parameters:
 *       - in: path
 *         name: traceId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       '200':
 *         description: Failure analysis
 *       '404':
 *         description: Trace not found or has no failure
 *       '500':
 *         description: Server error
 */
export async function analyseTrace(req: Request, res: Response): Promise<void> {
  try {
    const { traceId } = req.params;
    if (!traceId || typeof traceId !== "string") {
      sendApiError(res, 400, "BAD_REQUEST", "traceId is required");
      return;
    }

    const analysis = await taskDebuggerService.analyseFailure(traceId);
    if (!analysis) {
      sendApiError(
        res,
        404,
        "NOT_FOUND",
        `No failure found for trace ${traceId}`,
      );
      return;
    }

    res.json({
      success: true,
      data: {
        traceId,
        taskName: analysis.trace.taskName,
        status: analysis.trace.status,
        startedAt: analysis.trace.startedAt,
        finishedAt: analysis.trace.finishedAt,
        totalDurationMs: analysis.trace.totalDurationMs,
        // The step where execution halted and what failed
        failedAtStep: analysis.trace.failedAtStep,
        failedStep: analysis.failedStep,
        failureDetail: analysis.failureDetail,
        // All steps before the failure for step-through navigation
        precedingSteps: analysis.precedingSteps,
        // Full step list for complete picture
        allSteps: analysis.trace.steps,
        meta: analysis.trace.meta,
      },
    });
  } catch (err) {
    console.error("[TaskDebuggerController] analyseTrace error:", err);
    sendApiError(res, 500, "INTERNAL_SERVER_ERROR");
  }
}
