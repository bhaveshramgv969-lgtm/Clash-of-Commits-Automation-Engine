import {
  ExecutionCheckpoint,
  PersistedEngineState,
  ResourceSnapshot,
  SafetyGuardrails,
} from '../types/workflow';

export const CHECKPOINTS_STORAGE_KEY = 'execution_checkpoints';
export const ENGINE_STATE_STORAGE_KEY = 'clashflow_engine_state';

export const INITIAL_RESOURCES: ResourceSnapshot = {
  gold: 2450000,
  elixir: 2180000,
  gems: 1420,
  trophies: 2140,
  armyReadiness: 100,
  wallsUpgraded: 14,
};

export const INITIAL_GUARDRAILS: SafetyGuardrails = {
  zeroGemSpendLock: true,
  maxRaidLimit: 10,
  minTrophyFloor: 1800,
};

export function createRunId(): string {
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function buildIdempotencyKey(
  runId: string,
  raidIndex: number,
  stepId: string,
  iteration: number
): string {
  return `${runId}:raid-${raidIndex}:step-${stepId}:iter-${iteration}`;
}

export function readCheckpoints(storageKey = CHECKPOINTS_STORAGE_KEY): ExecutionCheckpoint[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeCheckpoints(
  checkpoints: ExecutionCheckpoint[],
  storageKey = CHECKPOINTS_STORAGE_KEY
): void {
  try {
    // Keep up to the most recent 250 checkpoints to prevent quota bloat
    const trimmed = checkpoints.slice(-250);
    localStorage.setItem(storageKey, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function upsertCheckpoint(
  checkpoint: ExecutionCheckpoint,
  storageKey = CHECKPOINTS_STORAGE_KEY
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

export function isCheckpointDone(
  idempotencyKey: string,
  storageKey = CHECKPOINTS_STORAGE_KEY
): boolean {
  const checkpoints = readCheckpoints(storageKey);
  return checkpoints.some(
    (cp) => cp.idempotency_key === idempotencyKey && cp.status === 'DONE'
  );
}

export function clearCheckpoints(storageKey = CHECKPOINTS_STORAGE_KEY): void {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // noop
  }
}

export function saveEngineState(
  state: PersistedEngineState,
  storageKey = ENGINE_STATE_STORAGE_KEY
): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // noop
  }
}

export function loadEngineState(
  storageKey = ENGINE_STATE_STORAGE_KEY
): PersistedEngineState | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    return JSON.parse(raw) as PersistedEngineState;
  } catch {
    return null;
  }
}

export function clearEngineState(storageKey = ENGINE_STATE_STORAGE_KEY): void {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // noop
  }
}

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
 * Inspects persisted `execution_checkpoints` and saved engine state to compute
 * an idempotent crash-recovery plan that skips all DONE checkpoints and resumes
 * cleanly from the exact interrupted step without double-counting loot or raids.
 */
export function computeRecoveryPlan(
  runId: string,
  fallbackStepId: string,
  checkpointsKey = CHECKPOINTS_STORAGE_KEY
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
