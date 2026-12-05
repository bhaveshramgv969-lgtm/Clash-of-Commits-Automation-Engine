import { RETENTION, STORAGE_KEYS } from '../config/constants';
import {
  safeJsonParse,
  validateCheckpoint,
  validatePersistedEngineState,
} from '../security/validators';
import { ExecutionCheckpoint, PersistedEngineState } from '../types/workflow';

export interface RecoveryPlan {
  hasRecoverableRun: boolean;
  runId: string;
  skippedDoneCount: number;
  resumeStepId: string;
  raidIndex: number;
  iteration: number;
  lastCheckpoint: ExecutionCheckpoint | null;
}

/**
 * Generates a unique workflow run identifier.
 *
 * @returns Unique run identifier string prefixed with `run-`.
 */
export function createRunId(): string {
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Constructs a deterministic idempotency key for a specific raid step execution.
 *
 * @param runId - Active workflow run identifier.
 * @param raidIndex - 1-based raid cycle index.
 * @param stepId - Workflow node identifier.
 * @param iteration - Monotonic attempt/branch counter within the run.
 * @returns Composite idempotency key string.
 */
export function buildIdempotencyKey(
  runId: string,
  raidIndex: number,
  stepId: string,
  iteration: number
): string {
  return `${runId}:raid-${raidIndex}:step-${stepId}:iter-${iteration}`;
}

/**
 * Reads and schema-validates persisted checkpoints from `localStorage`.
 * Rejects tampered, malformed, or prototype-polluted entries safely.
 *
 * @param storageKey - Target `localStorage` key (defaults to `execution_checkpoints`).
 * @returns Array of validated `ExecutionCheckpoint` records.
 */
export function readCheckpoints(
  storageKey: string = STORAGE_KEYS.CHECKPOINTS
): ExecutionCheckpoint[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = safeJsonParse<unknown[]>(raw);
    if (!parsed.ok || !Array.isArray(parsed.data)) return [];

    const validated: ExecutionCheckpoint[] = [];
    for (const item of parsed.data) {
      const cp = validateCheckpoint(item);
      if (cp) validated.push(cp);
    }
    return validated;
  } catch {
    return [];
  }
}

/**
 * Writes validated checkpoints to `localStorage`, bounding history length.
 *
 * @param checkpoints - Checkpoints to persist.
 * @param storageKey - Target `localStorage` key (defaults to `execution_checkpoints`).
 */
export function writeCheckpoints(
  checkpoints: ExecutionCheckpoint[],
  storageKey: string = STORAGE_KEYS.CHECKPOINTS
): void {
  try {
    const trimmed = checkpoints.slice(-RETENTION.MAX_STORED_CHECKPOINTS);
    localStorage.setItem(storageKey, JSON.stringify(trimmed));
  } catch {
    return undefined;
  }
}

/**
 * Inserts or updates a checkpoint keyed by `idempotency_key` in `localStorage`.
 *
 * @param checkpoint - Checkpoint record to upsert.
 * @param storageKey - Target `localStorage` key.
 * @returns Updated list of stored checkpoints.
 */
export function upsertCheckpoint(
  checkpoint: ExecutionCheckpoint,
  storageKey: string = STORAGE_KEYS.CHECKPOINTS
): ExecutionCheckpoint[] {
  const existing = readCheckpoints(storageKey);
  const idx = existing.findIndex((c) => c.idempotency_key === checkpoint.idempotency_key);
  let next: ExecutionCheckpoint[];
  if (idx >= 0) {
    next = [...existing];
    next[idx] = checkpoint;
  } else {
    next = [...existing, checkpoint];
  }
  writeCheckpoints(next, storageKey);
  return next;
}

/**
 * Checks whether a step identified by `idempotencyKey` has already completed (`DONE`).
 *
 * @param idempotencyKey - Deterministic step idempotency key.
 * @param storageKey - Target `localStorage` key.
 * @returns True if a `DONE` checkpoint exists for the given key.
 */
export function isCheckpointDone(
  idempotencyKey: string,
  storageKey: string = STORAGE_KEYS.CHECKPOINTS
): boolean {
  const checkpoints = readCheckpoints(storageKey);
  return checkpoints.some(
    (cp) => cp.idempotency_key === idempotencyKey && cp.status === 'DONE'
  );
}

/**
 * Clears all stored checkpoints for the specified key.
 *
 * @param storageKey - Target `localStorage` key.
 */
export function clearCheckpoints(storageKey: string = STORAGE_KEYS.CHECKPOINTS): void {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    return undefined;
  }
}

/**
 * Persists the current engine snapshot to `localStorage`.
 *
 * @param state - Engine state snapshot to serialize.
 * @param storageKey - Target `localStorage` key.
 */
export function saveEngineState(
  state: PersistedEngineState,
  storageKey: string = STORAGE_KEYS.ENGINE_STATE
): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    return undefined;
  }
}

/**
 * Loads and strictly validates a persisted engine snapshot from `localStorage`.
 * Rejects tampered, schema-invalid, or prototype-polluted payloads.
 *
 * @param allowedTemplateIds - Allowlist of valid workflow template IDs.
 * @param storageKey - Target `localStorage` key.
 * @returns Validated `PersistedEngineState` or null if missing/invalid.
 */
export function loadEngineState(
  allowedTemplateIds: readonly string[],
  storageKey: string = STORAGE_KEYS.ENGINE_STATE
): PersistedEngineState | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = safeJsonParse<unknown>(raw);
    if (!parsed.ok) return null;
    return validatePersistedEngineState(parsed.data, allowedTemplateIds);
  } catch {
    return null;
  }
}

/**
 * Removes persisted engine state from `localStorage`.
 *
 * @param storageKey - Target `localStorage` key.
 */
export function clearEngineState(storageKey: string = STORAGE_KEYS.ENGINE_STATE): void {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    return undefined;
  }
}

/**
 * Inspects persisted `execution_checkpoints` to compute an idempotent crash-recovery plan
 * that skips all `DONE` steps and resumes cleanly from the exact interrupted step.
 *
 * @param runId - Target run identifier to recover.
 * @param fallbackStepId - Default starting node ID if no checkpoints exist.
 * @param checkpointsKey - Target `localStorage` checkpoints key.
 * @returns Computed `RecoveryPlan` detailing skipped steps and resume coordinates.
 */
export function computeRecoveryPlan(
  runId: string,
  fallbackStepId: string,
  checkpointsKey: string = STORAGE_KEYS.CHECKPOINTS
): RecoveryPlan {
  const all = readCheckpoints(checkpointsKey).filter((c) => c.run_id === runId);
  if (all.length === 0) {
    return {
      hasRecoverableRun: false,
      runId,
      skippedDoneCount: 0,
      resumeStepId: fallbackStepId,
      raidIndex: 1,
      iteration: 1,
      lastCheckpoint: null,
    };
  }

  const doneCount = all.filter((c) => c.status === 'DONE').length;
  const pending = all.filter((c) => c.status === 'PENDING');
  const latest = all[all.length - 1];

  if (pending.length > 0) {
    const interrupted = pending[pending.length - 1];
    return {
      hasRecoverableRun: true,
      runId,
      skippedDoneCount: doneCount,
      resumeStepId: interrupted.step_id,
      raidIndex: interrupted.raid_index,
      iteration: interrupted.iteration,
      lastCheckpoint: interrupted,
    };
  }

  return {
    hasRecoverableRun: true,
    runId,
    skippedDoneCount: doneCount,
    resumeStepId: latest.step_id,
    raidIndex: latest.raid_index,
    iteration: latest.iteration,
    lastCheckpoint: latest,
  };
}
