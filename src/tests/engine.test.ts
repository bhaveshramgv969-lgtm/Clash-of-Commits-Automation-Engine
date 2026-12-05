import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  INITIAL_GUARDRAILS,
  INITIAL_RESOURCES,
  LIMITS,
  STORAGE_KEYS,
} from '../config/constants';
import { STARTER_TEMPLATES } from '../data/templates';
import {
  buildIdempotencyKey,
  clearCheckpoints,
  clearEngineState,
  computeRecoveryPlan,
  loadEngineState,
  readCheckpoints,
  upsertCheckpoint,
} from '../engine/checkpointStore';
import {
  checkGemSpendGuardrail,
  checkLoopGuardrails,
  enforceResourceInvariants,
} from '../engine/guardrails';
import {
  applyGemSpendAction,
  executeWorkflowStep,
} from '../engine/workflowEngine';
import {
  buildHardenedWorkerSource,
  buildSandboxContext,
  evaluateConditionInSandbox,
} from '../security/sandboxEvaluator';
import {
  hasPrototypePollution,
  safeJsonParse,
  sanitizeErrorMessage,
  validateGuardrails,
  validatePredicateCode,
  validateTemplateId,
} from '../security/validators';
import { ExecutionCheckpoint, ResourceSnapshot } from '../types/workflow';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('ClashFlow Engine, Fault-Tolerant Persistence & Security Suite', () => {
  const template = STARTER_TEMPLATES[0];
  const allowedIds = STARTER_TEMPLATES.map((t) => t.id);

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('1. Multi-raid execution & deterministic state transitions', () => {
    it('executes trigger -> search -> deploy -> walls -> loop cleanly and advances raid index', async () => {
      const runId = 'run-multi-1';
      const resources: ResourceSnapshot = {
        ...INITIAL_RESOURCES,
        gold: 4_500_000, // Exceeds 4M threshold to verify wall dump
      };

      // Step 1: Verify Army
      const step1 = await executeWorkflowStep({
        runId,
        template,
        nodes: template.nodes,
        activeNodeId: 'node-trigger-army',
        phase: 'RUNNING',
        raidIndex: 1,
        iteration: 1,
        raidsCompleted: 0,
        resources,
        currentBase: null,
        guardrails: INITIAL_GUARDRAILS,
        evaluatorCode: 'return true;',
      });
      expect(step1.nextNodeId).toBe('node-action-search');
      expect(step1.logEntry.status).toBe('SUCCESS');

      // Step 2: Search for Match
      const step2 = await executeWorkflowStep({
        runId,
        template,
        nodes: template.nodes,
        activeNodeId: step1.nextNodeId,
        phase: 'RUNNING',
        raidIndex: step1.nextRaidIndex,
        iteration: step1.nextIteration,
        raidsCompleted: step1.nextRaidsCompleted,
        resources: step1.nextResources,
        currentBase: step1.nextBase,
        guardrails: INITIAL_GUARDRAILS,
        evaluatorCode: 'return true;',
      });
      expect(step2.nextNodeId).toBe('node-condition-loot');
      expect(step2.nextBase).not.toBeNull();

      // Step 3: Deploy Army
      const step3 = await executeWorkflowStep({
        runId,
        template,
        nodes: template.nodes,
        activeNodeId: 'node-action-deploy',
        phase: 'RUNNING',
        raidIndex: 1,
        iteration: 1,
        raidsCompleted: 0,
        resources: step2.nextResources,
        currentBase: step2.nextBase,
        guardrails: INITIAL_GUARDRAILS,
        evaluatorCode: 'return true;',
      });
      expect(step3.nextNodeId).toBe('node-action-walls');
      expect(step3.nextRaidsCompleted).toBe(1);
      expect(step3.nextResources.gold).toBeGreaterThan(resources.gold);

      // Step 4: Return Home & Dump Excess Loot into Walls
      const step4 = await executeWorkflowStep({
        runId,
        template,
        nodes: template.nodes,
        activeNodeId: step3.nextNodeId,
        phase: 'RUNNING',
        raidIndex: step3.nextRaidIndex,
        iteration: step3.nextIteration,
        raidsCompleted: step3.nextRaidsCompleted,
        resources: step3.nextResources,
        currentBase: step3.nextBase,
        guardrails: INITIAL_GUARDRAILS,
        evaluatorCode: 'return true;',
      });
      expect(step4.nextNodeId).toBe('node-loop-repeat');
      expect(step4.nextResources.wallsUpgraded).toBeGreaterThan(resources.wallsUpgraded);
      expect(step4.nextResources.armyReadiness).toBe(100);

      // Step 5: Loop check advances to Raid #2
      const step5 = await executeWorkflowStep({
        runId,
        template,
        nodes: template.nodes,
        activeNodeId: step4.nextNodeId,
        phase: 'RUNNING',
        raidIndex: step4.nextRaidIndex,
        iteration: step4.nextIteration,
        raidsCompleted: step4.nextRaidsCompleted,
        resources: step4.nextResources,
        currentBase: step4.nextBase,
        guardrails: INITIAL_GUARDRAILS,
        evaluatorCode: 'return true;',
      });
      expect(step5.nextNodeId).toBe('node-trigger-army');
      expect(step5.nextRaidIndex).toBe(2);
      expect(step5.nextPhase).toBe('RUNNING');
    });
  });

  describe('2. Mid-raid crash & Connection Lost recovery with strict idempotency', () => {
    it('skips DONE checkpoints during recovery and never double-counts loot or raids', async () => {
      const runId = 'run-crash-idempotent';
      const deployKey = buildIdempotencyKey(runId, 1, 'node-action-deploy', 1);
      const wallsKey = buildIdempotencyKey(runId, 1, 'node-action-walls', 1);

      const postDeployResources: ResourceSnapshot = {
        ...INITIAL_RESOURCES,
        gold: INITIAL_RESOURCES.gold + 520_000,
        elixir: INITIAL_RESOURCES.elixir + 480_000,
      };

      upsertCheckpoint({
        run_id: runId,
        step_id: 'node-action-deploy',
        node_label: 'Execute Saved Deployment Pattern',
        status: 'DONE',
        raid_index: 1,
        iteration: 1,
        idempotency_key: deployKey,
        timestamp: Date.now(),
        resources: postDeployResources,
        base: null,
      });

      upsertCheckpoint({
        run_id: runId,
        step_id: 'node-action-walls',
        node_label: 'Return Home & Dump Excess Loot into Walls',
        status: 'PENDING',
        raid_index: 1,
        iteration: 1,
        idempotency_key: wallsKey,
        timestamp: Date.now() + 5,
        resources: postDeployResources,
        base: null,
      });

      const plan = computeRecoveryPlan(runId, 'node-trigger-army');
      expect(plan.hasRecoverableRun).toBe(true);
      expect(plan.skippedDoneCount).toBe(1);
      expect(plan.resumeStepId).toBe('node-action-walls');

      // Re-invoking the already-DONE deploy step must be a zero-mutation idempotent skip
      const replayAttempt = await executeWorkflowStep({
        runId,
        template,
        nodes: template.nodes,
        activeNodeId: 'node-action-deploy',
        phase: 'RUNNING',
        raidIndex: 1,
        iteration: 1,
        raidsCompleted: 1,
        resources: postDeployResources,
        currentBase: null,
        guardrails: INITIAL_GUARDRAILS,
        evaluatorCode: 'return true;',
      });

      expect(replayAttempt.skippedByIdempotency).toBe(true);
      expect(replayAttempt.nextResources.gold).toBe(postDeployResources.gold);
      expect(replayAttempt.nextResources.elixir).toBe(postDeployResources.elixir);
      expect(replayAttempt.nextRaidsCompleted).toBe(1);
      expect(replayAttempt.logEntry.status).toBe('RECOVERED');
    });
  });

  describe('3. Security validation, prototype pollution rejection & sandbox hardening', () => {
    it('rejects prototype pollution payloads in safeJsonParse and localStorage hydration', () => {
      const protoPayload = '{"__proto__":{"polluted":true}}';
      const constructorPayload = '{"constructor":{"prototype":{"isAdmin":true}}}';

      expect(safeJsonParse(protoPayload).ok).toBe(false);
      expect(safeJsonParse(constructorPayload).ok).toBe(false);
      expect(hasPrototypePollution(JSON.parse(protoPayload))).toBe(true);

      localStorage.setItem(STORAGE_KEYS.CHECKPOINTS, protoPayload);
      expect(readCheckpoints()).toEqual([]);

      localStorage.setItem(STORAGE_KEYS.ENGINE_STATE, constructorPayload);
      expect(loadEngineState(allowedIds)).toBeNull();
    });

    it('rejects tampered or negative-resource checkpoints during storage hydration', () => {
      const tampered: ExecutionCheckpoint = {
        run_id: 'tampered',
        step_id: 'node-trigger-army',
        node_label: 'Verify Army',
        status: 'DONE',
        raid_index: 1,
        iteration: 1,
        idempotency_key: 'tampered-key',
        timestamp: Date.now(),
        resources: { ...INITIAL_RESOURCES, gems: -9999 },
        base: null,
      };
      localStorage.setItem(STORAGE_KEYS.CHECKPOINTS, JSON.stringify([tampered]));
      expect(readCheckpoints()).toEqual([]);

      clearCheckpoints();
      clearEngineState();
    });

    it('blocks forbidden globals (fetch, eval, Function, importScripts, globalThis) in predicate validator', () => {
      const dangerousSnippets = [
        'return fetch("https://evil.test");',
        'return eval("1+1") === 2;',
        'return new Function("return true")();',
        'importScripts("https://evil.test/x.js"); return true;',
        'return globalThis.location !== undefined;',
        'return window.document.cookie.length > 0;',
        'return base.__proto__ !== null;',
      ];

      for (const snippet of dangerousSnippets) {
        const res = validatePredicateCode(snippet);
        expect(res.ok).toBe(false);
      }

      expect(
        validatePredicateCode('return base.gold + base.elixir > 800000 && base.isDead;').ok
      ).toBe(true);
      expect(validatePredicateCode('while(true) {}').ok).toBe(true);
    });

    it('shadows dangerous globals in generated Blob Worker source and enforces strict timeout', async () => {
      const workerSource = buildHardenedWorkerSource('return base.isDead;');
      expect(workerSource).toContain('importScripts');
      expect(workerSource).toContain('fetch');
      expect(workerSource).toContain('XMLHttpRequest');
      expect(workerSource).toContain('WebSocket');
      expect(workerSource).toContain('globalThis');
      expect(workerSource).toContain('Object.freeze');

      // Simulate a hanging infinite-loop Worker via mocked Worker/Blob/URL
      const terminateSpy = vi.fn();
      class HangingWorkerMock {
        onmessage: ((ev: MessageEvent) => void) | null = null;
        onerror: ((ev: ErrorEvent) => void) | null = null;
        postMessage = vi.fn();
        terminate = terminateSpy;
      }

      vi.stubGlobal('Worker', HangingWorkerMock);
      vi.stubGlobal('Blob', class MockBlob {});
      vi.stubGlobal('URL', {
        createObjectURL: () => 'blob:mock-worker',
        revokeObjectURL: vi.fn(),
      });

      const ctx = buildSandboxContext(
        {
          id: 'b-1',
          villageName: 'Test Ruins',
          thLevel: 11,
          gold: 500_000,
          elixir: 500_000,
          trophyOffer: 20,
          isDead: true,
          thExposed: false,
          defensePower: 40,
          buildings: [],
        },
        INITIAL_RESOURCES,
        INITIAL_GUARDRAILS
      );

      const res = await evaluateConditionInSandbox('while(true) {}', ctx, 40);
      expect(res.ok).toBe(false);
      expect(res.timedOut).toBe(true);
      expect(terminateSpy).toHaveBeenCalledTimes(1);
    });

    it('enforces Zero-Gem-Spend circuit breaker at both UI action and reducer invariant levels', () => {
      const uiDecision = checkGemSpendGuardrail(25, 'Instant Train', {
        ...INITIAL_GUARDRAILS,
        zeroGemSpendLock: true,
      });
      expect(uiDecision.allowed).toBe(false);
      expect(uiDecision.gemsSpent).toBe(0);

      const actionResult = applyGemSpendAction({
        runId: 'run-gem',
        raidIndex: 1,
        stepId: 'node-trigger-army',
        iteration: 1,
        requestedGems: 25,
        actionDescription: 'Gem Boost',
        resources: INITIAL_RESOURCES,
        guardrails: { ...INITIAL_GUARDRAILS, zeroGemSpendLock: true },
      });
      expect(actionResult.allowed).toBe(false);
      expect(actionResult.nextResources.gems).toBe(INITIAL_RESOURCES.gems);
      expect(actionResult.logEntry.status).toBe('SAFETY_BLOCKED');

      const invariant = enforceResourceInvariants(
        INITIAL_RESOURCES,
        { ...INITIAL_RESOURCES, gems: INITIAL_RESOURCES.gems - 100 },
        { ...INITIAL_GUARDRAILS, zeroGemSpendLock: true }
      );
      expect(invariant.gemViolationBlocked).toBe(true);
      expect(invariant.safeResources.gems).toBe(INITIAL_RESOURCES.gems);
    });

    it('sanitizes error messages by stripping URLs, worker blobs, and stack frames', () => {
      const raw = new Error(
        'SyntaxError at https://attacker.example/app.ts:42:10\n    at Object.<anonymous> (/app/src/worker.ts:12:3)'
      );
      const clean = sanitizeErrorMessage(raw);
      expect(clean).not.toContain('https://attacker.example');
      expect(clean).not.toContain('/app/src/worker.ts');
      expect(clean).not.toContain('\n');
    });
  });

  describe('4. Boundary edge cases', () => {
    it('halts workflow safely when trophies drop below Minimum Trophy Floor or Max Raid Limit is met', async () => {
      const floorCheck = checkLoopGuardrails(
        3,
        { ...INITIAL_RESOURCES, trophies: 1790 },
        { ...INITIAL_GUARDRAILS, minTrophyFloor: 1800 }
      );
      expect(floorCheck.canContinue).toBe(false);
      expect(floorCheck.haltReason).toBe('MIN_TROPHY_FLOOR');

      const stepHalt = await executeWorkflowStep({
        runId: 'run-floor',
        template,
        nodes: template.nodes,
        activeNodeId: 'node-loop-repeat',
        phase: 'RUNNING',
        raidIndex: 3,
        iteration: 3,
        raidsCompleted: 3,
        resources: { ...INITIAL_RESOURCES, trophies: 1780 },
        currentBase: null,
        guardrails: { ...INITIAL_GUARDRAILS, minTrophyFloor: 1800 },
        evaluatorCode: 'return true;',
      });
      expect(stepHalt.nextPhase).toBe('GUARDRAIL_HALTED');
      expect(stepHalt.logEntry.status).toBe('HALTED');

      const maxRaidStep = await executeWorkflowStep({
        runId: 'run-max',
        template,
        nodes: template.nodes,
        activeNodeId: 'node-loop-repeat',
        phase: 'RUNNING',
        raidIndex: 10,
        iteration: 10,
        raidsCompleted: 10,
        resources: INITIAL_RESOURCES,
        currentBase: null,
        guardrails: { ...INITIAL_GUARDRAILS, maxRaidLimit: 10 },
        evaluatorCode: 'return true;',
      });
      expect(maxRaidStep.nextPhase).toBe('COMPLETED');
    });

    it('rejects empty, oversized, or unbalanced predicate scripts and clamps invalid guardrail inputs', () => {
      expect(validatePredicateCode('').ok).toBe(false);
      expect(validatePredicateCode('   \n  ').ok).toBe(false);
      expect(validatePredicateCode('return base.gold + (').ok).toBe(false);
      expect(validatePredicateCode('a'.repeat(LIMITS.MAX_PREDICATE_LENGTH + 1)).ok).toBe(false);

      const clamped = validateGuardrails({
        zeroGemSpendLock: 'invalid' as unknown as boolean,
        maxRaidLimit: 9999,
        minTrophyFloor: -250,
      });
      expect(clamped.zeroGemSpendLock).toBe(true);
      expect(clamped.maxRaidLimit).toBe(LIMITS.MAX_RAID_LIMIT);
      expect(clamped.minTrophyFloor).toBe(LIMITS.MIN_TROPHY_FLOOR);

      expect(validateTemplateId('unknown-tpl', allowedIds)).toBe(allowedIds[0]);
    });
  });
});
