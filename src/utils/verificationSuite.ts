import { generateEnemyBase } from '../data/templates';
import { ExecutionCheckpoint, VerificationTestResult } from '../types/workflow';
import {
  buildIdempotencyKey,
  clearCheckpoints,
  computeRecoveryPlan,
  INITIAL_GUARDRAILS,
  INITIAL_RESOURCES,
  isCheckpointDone,
  readCheckpoints,
  upsertCheckpoint,
} from './checkpointStore';
import { checkGemSpendGuardrail, checkLoopGuardrails } from './guardrails';
import { buildSandboxContext, evaluateConditionInSandbox } from './sandboxEvaluator';

const TEST_STORAGE_KEY = '__clashflow_self_test_checkpoints';

export async function runVerificationSuite(): Promise<VerificationTestResult[]> {
  const results: VerificationTestResult[] = [];

  // Test 1: Step Checkpoint Persistence
  {
    const t0 = performance.now();
    clearCheckpoints(TEST_STORAGE_KEY);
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
    upsertCheckpoint(cpPending, TEST_STORAGE_KEY);

    const cpDone: ExecutionCheckpoint = {
      ...cpPending,
      status: 'DONE',
      timestamp: Date.now() + 10,
    };
    upsertCheckpoint(cpDone, TEST_STORAGE_KEY);

    const stored = readCheckpoints(TEST_STORAGE_KEY);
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
        ? `Verified PENDING -> DONE transition persisted to localStorage (${key}).`
        : 'Failed to persist or retrieve step checkpoint schema.',
    });
    clearCheckpoints(TEST_STORAGE_KEY);
  }

  // Test 2: Crash Recovery Without Duplicate Raid Counting
  {
    const t0 = performance.now();
    clearCheckpoints(TEST_STORAGE_KEY);
    const runId = 'test-run-recovery';
    const deployKey = buildIdempotencyKey(runId, 1, 'node-action-deploy', 1);
    const wallsKey = buildIdempotencyKey(runId, 1, 'node-action-walls', 1);

    // Step 1: Deploy finished DONE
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
      TEST_STORAGE_KEY
    );

    // Step 2: Walls interrupted mid-flight (PENDING)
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
      TEST_STORAGE_KEY
    );

    // Simulate idempotent replay after crash
    let appliedLootCount = 0;
    let totalGoldDelta = 0;
    const applyDeployRewardOnce = () => {
      if (!isCheckpointDone(deployKey, TEST_STORAGE_KEY)) {
        appliedLootCount += 1;
        totalGoldDelta += 450000;
      }
    };

    // Call twice during simulated recovery
    applyDeployRewardOnce();
    applyDeployRewardOnce();

    const plan = computeRecoveryPlan(runId, 'node-trigger-army', TEST_STORAGE_KEY);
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
    clearCheckpoints(TEST_STORAGE_KEY);
  }

  // Test 3: Infinite-Loop Sandbox Timeout Protection
  {
    const t0 = performance.now();
    const base = generateEnemyBase(true);
    const ctx = buildSandboxContext(base, INITIAL_RESOURCES, INITIAL_GUARDRAILS);
    const evalResult = await evaluateConditionInSandbox('while(true) {}', ctx, 150);

    const passed = !evalResult.ok && evalResult.timedOut && evalResult.durationMs < 600;
    results.push({
      id: 'test-sandbox-timeout',
      name: 'Infinite-Loop Sandbox Timeout Protection',
      category: 'Web Worker Sandbox',
      passed,
      durationMs: Math.round(performance.now() - t0),
      detail: passed
        ? `Terminated "while(true){}" worker in ${evalResult.durationMs}ms without blocking UI thread.`
        : `Sandbox did not terminate infinite loop as expected (${evalResult.error ?? 'no error'}).`,
    });
  }

  // Test 4: Zero-Gem-Spend Circuit Breaker Enforcement + Trophy Floor Check
  {
    const t0 = performance.now();
    const gemCheck = checkGemSpendGuardrail(25, 'Instant Train Army', {
      ...INITIAL_GUARDRAILS,
      zeroGemSpendLock: true,
    });
    const floorCheck = checkLoopGuardrails(
      2,
      { ...INITIAL_RESOURCES, trophies: 1750 },
      { ...INITIAL_GUARDRAILS, minTrophyFloor: 1800 }
    );

    const passed =
      gemCheck.allowed === false &&
      gemCheck.gemsSpent === 0 &&
      floorCheck.canContinue === false &&
      floorCheck.haltReason === 'MIN_TROPHY_FLOOR';

    results.push({
      id: 'test-zero-gem-circuit-breaker',
      name: 'Zero-Gem-Spend & Trophy Floor Circuit Breakers',
      category: 'Safety Guardrails',
      passed,
      durationMs: Math.round(performance.now() - t0),
      detail: passed
        ? `Blocked 25-Gem spend (gemsSpent=0) and halted run when trophies (1750) fell below floor (1800).`
        : 'Safety circuit breaker failed to block gem spend or enforce trophy floor.',
    });
  }

  return results;
}
