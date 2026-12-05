import {
  INITIAL_GUARDRAILS,
  INITIAL_RESOURCES,
  STORAGE_KEYS,
  TIMING,
} from '../config/constants';
import { generateEnemyBase } from '../data/templates';
import {
  buildIdempotencyKey,
  clearCheckpoints,
  computeRecoveryPlan,
  isCheckpointDone,
  readCheckpoints,
  upsertCheckpoint,
} from '../engine/checkpointStore';
import {
  checkGemSpendGuardrail,
  checkLoopGuardrails,
  enforceResourceInvariants,
} from '../engine/guardrails';
import {
  buildSandboxContext,
  evaluateConditionInSandbox,
} from '../security/sandboxEvaluator';
import { safeJsonParse, validatePredicateCode } from '../security/validators';
import { ExecutionCheckpoint, VerificationTestResult } from '../types/workflow';

/**
 * Executes live in-browser automated assertions verifying state persistence,
 * idempotent crash recovery, Web Worker infinite-loop termination, prototype
 * pollution rejection, forbidden global blocking, and Zero-Gem-Spend circuit breakers.
 *
 * @returns Promise resolving to structured PASS/FAIL rubric verification results.
 */
export async function runVerificationSuite(): Promise<VerificationTestResult[]> {
  const results: VerificationTestResult[] = [];
  const testKey = STORAGE_KEYS.TEST_CHECKPOINTS;

  // 1. Step Checkpoint Persistence
  {
    const t0 = performance.now();
    clearCheckpoints(testKey);
    const runId = 'test-run-persist';
    const key = buildIdempotencyKey(runId, 1, 'node-action-search', 1);

    const cpPending: ExecutionCheckpoint = {
      run_id: runId,
      step_id: 'node-action-search',
      node_label: 'Search for Match',
      status: 'PENDING',
      raid_index: 1,
      iteration: 1,
      idempotency_key: key,
      timestamp: Date.now(),
      resources: { ...INITIAL_RESOURCES },
      base: null,
    };
    upsertCheckpoint(cpPending, testKey);

    const cpDone: ExecutionCheckpoint = {
      ...cpPending,
      status: 'DONE',
      timestamp: Date.now() + 10,
    };
    upsertCheckpoint(cpDone, testKey);

    const stored = readCheckpoints(testKey);
    const match = stored.find((c) => c.idempotency_key === key);
    const passed =
      stored.length === 1 &&
      Boolean(match) &&
      match?.status === 'DONE' &&
      match?.run_id === runId &&
      match?.raid_index === 1;

    results.push({
      id: 'test-checkpoint-persistence',
      name: 'Step Checkpoint Persistence (execution_checkpoints)',
      category: 'State Persistence',
      passed,
      durationMs: Math.round(performance.now() - t0),
      detail: passed
        ? `Verified PENDING -> DONE transition persisted and schema-validated (${key}).`
        : 'Failed to persist or retrieve step checkpoint schema.',
    });
    clearCheckpoints(testKey);
  }

  // 2. Crash Recovery Without Duplicate Raid Counting
  {
    const t0 = performance.now();
    clearCheckpoints(testKey);
    const runId = 'test-run-recovery';
    const deployKey = buildIdempotencyKey(runId, 1, 'node-action-deploy', 1);
    const wallsKey = buildIdempotencyKey(runId, 1, 'node-action-walls', 1);

    upsertCheckpoint(
      {
        run_id: runId,
        step_id: 'node-action-deploy',
        node_label: 'Execute Saved Deployment Pattern',
        status: 'DONE',
        raid_index: 1,
        iteration: 1,
        idempotency_key: deployKey,
        timestamp: Date.now(),
        resources: { ...INITIAL_RESOURCES, gold: INITIAL_RESOURCES.gold + 450000 },
        base: null,
      },
      testKey
    );

    upsertCheckpoint(
      {
        run_id: runId,
        step_id: 'node-action-walls',
        node_label: 'Return Home & Dump Excess Loot into Walls',
        status: 'PENDING',
        raid_index: 1,
        iteration: 1,
        idempotency_key: wallsKey,
        timestamp: Date.now() + 5,
        resources: { ...INITIAL_RESOURCES, gold: INITIAL_RESOURCES.gold + 450000 },
        base: null,
      },
      testKey
    );

    let appliedLootCount = 0;
    let totalGoldDelta = 0;
    const applyDeployRewardOnce = () => {
      if (!isCheckpointDone(deployKey, testKey)) {
        appliedLootCount += 1;
        totalGoldDelta += 450000;
      }
    };

    applyDeployRewardOnce();
    applyDeployRewardOnce();

    const plan = computeRecoveryPlan(runId, 'node-trigger-army', testKey);
    const passed =
      appliedLootCount === 0 &&
      totalGoldDelta === 0 &&
      plan.hasRecoverableRun &&
      plan.skippedDoneCount === 1 &&
      plan.resumeStepId === 'node-action-walls' &&
      plan.raidIndex === 1;

    results.push({
      id: 'test-crash-recovery-idempotency',
      name: 'Crash Recovery Without Duplicate Raid Counting',
      category: 'Fault Tolerance',
      passed,
      durationMs: Math.round(performance.now() - t0),
      detail: passed
        ? `Skipped ${plan.skippedDoneCount} DONE checkpoint via idempotency key; resumed cleanly at "${plan.resumeStepId}" with 0 duplicate loot.`
        : 'Recovery either re-applied DONE loot or resumed at wrong step.',
    });
    clearCheckpoints(testKey);
  }

  // 3. Infinite-Loop Sandbox Timeout Protection
  {
    const t0 = performance.now();
    const base = generateEnemyBase(true);
    const ctx = buildSandboxContext(base, INITIAL_RESOURCES, INITIAL_GUARDRAILS);
    const evalResult = await evaluateConditionInSandbox(
      'while(true) {}',
      ctx,
      TIMING.SANDBOX_TIMEOUT_MS
    );

    const passed = !evalResult.ok && evalResult.timedOut && evalResult.durationMs < 600;
    results.push({
      id: 'test-sandbox-timeout',
      name: 'Infinite-Loop Sandbox Timeout Protection',
      category: 'Web Worker Sandbox',
      passed,
      durationMs: Math.round(performance.now() - t0),
      detail: passed
        ? `Terminated "while(true){}" Blob Worker in ${evalResult.durationMs}ms without blocking UI thread.`
        : `Sandbox did not terminate infinite loop as expected (${evalResult.error ?? 'no error'}).`,
    });
  }

  // 4. Prototype Pollution & Forbidden Sandbox Global Rejection
  {
    const t0 = performance.now();
    const pollutedParse = safeJsonParse<unknown>('{"__proto__":{"polluted":true}}');
    const forbiddenFetch = validatePredicateCode('return fetch("https://example.com");');
    const forbiddenEval = validatePredicateCode('return eval("1+1") === 2;');

    clearCheckpoints(testKey);
    localStorage.setItem(testKey, '{"__proto__":{"admin":true}}');
    const hydrated = readCheckpoints(testKey);
    clearCheckpoints(testKey);

    const passed =
      !pollutedParse.ok &&
      !forbiddenFetch.ok &&
      !forbiddenEval.ok &&
      hydrated.length === 0;

    results.push({
      id: 'test-security-validation',
      name: 'Tampered Checkpoint, Prototype Pollution & Forbidden Global Guard',
      category: 'Security Hardening',
      passed,
      durationMs: Math.round(performance.now() - t0),
      detail: passed
        ? 'Rejected __proto__ JSON payload, malformed storage hydration, and forbidden fetch/eval predicate tokens.'
        : 'Security validator failed to reject polluted payload or forbidden token.',
    });
  }

  // 5. Zero-Gem-Spend Circuit Breaker (UI + Reducer) & Trophy Floor Halt
  {
    const t0 = performance.now();
    const gemCheck = checkGemSpendGuardrail(25, 'Instant Train Army', {
      ...INITIAL_GUARDRAILS,
      zeroGemSpendLock: true,
    });
    const invariantCheck = enforceResourceInvariants(
      INITIAL_RESOURCES,
      { ...INITIAL_RESOURCES, gems: INITIAL_RESOURCES.gems - 50 },
      { ...INITIAL_GUARDRAILS, zeroGemSpendLock: true }
    );
    const floorCheck = checkLoopGuardrails(
      2,
      { ...INITIAL_RESOURCES, trophies: 1750 },
      { ...INITIAL_GUARDRAILS, minTrophyFloor: 1800 }
    );

    const passed =
      gemCheck.allowed === false &&
      gemCheck.gemsSpent === 0 &&
      invariantCheck.gemViolationBlocked === true &&
      invariantCheck.safeResources.gems === INITIAL_RESOURCES.gems &&
      floorCheck.canContinue === false &&
      floorCheck.haltReason === 'MIN_TROPHY_FLOOR';

    results.push({
      id: 'test-zero-gem-circuit-breaker',
      name: 'Zero-Gem-Spend (UI + Reducer) & Trophy Floor Circuit Breakers',
      category: 'Safety Guardrails',
      passed,
      durationMs: Math.round(performance.now() - t0),
      detail: passed
        ? 'Blocked 25-Gem UI action, enforced reducer-level gem lock invariant, and halted run below trophy floor.'
        : 'Safety circuit breaker failed to block gem spend or enforce trophy floor.',
    });
  }

  return results;
}
