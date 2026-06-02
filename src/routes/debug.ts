/**
 * TaskDebugger Routes – Issue #422
 *
 * Mounts the execution trace debugger under /api/v1/debug
 *
 * Endpoints:
 *   GET /api/v1/debug/traces              – list traces
 *   GET /api/v1/debug/traces/failed       – list failed traces
 *   GET /api/v1/debug/traces/:traceId     – single trace
 *   GET /api/v1/debug/traces/:traceId/analyse – failure analysis / step highlighter
 */

import { Router } from "express";
import {
  analyseTrace,
  getTrace,
  listFailedTraces,
  listTraces,
} from "../controllers/taskDebuggerController.js";

const router = Router();

// List all traces (with optional filters)
router.get("/traces", listTraces);

// List only failed traces (specific path must come BEFORE /:traceId)
router.get("/traces/failed", listFailedTraces);

// Failure analysis for a specific trace (specific sub-path before /:traceId)
router.get("/traces/:traceId/analyse", analyseTrace);

// Single trace detail
router.get("/traces/:traceId", getTrace);

export default router;
