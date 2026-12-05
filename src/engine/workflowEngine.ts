import { SIMULATION, STORAGE_KEYS, TIMING } from '../config/constants';
import { generateEnemyBase } from '../data/templates';
import {
  buildSandboxContext,
  evaluateConditionInSandbox,
} from '../security/sandboxEvaluator';
import {
  EnemyBase,
  EnginePhase,
  ExecutionCheckpoint,
  NodeRuntimeState,
  RaidLogEntry,
  ResourceSnapshot,
  SafetyGuardrails,
  WorkflowNode,
  WorkflowTemplate,
} from '../types/workflow';
import {
  buildIdempotencyKey,
  isCheckpointDone,
  readCheckpoints,
  upsertCheckpoint,
} from './checkpointStore';
import {
  checkGemSpendGuardrail,
  checkLoopGuardrails,
  enforceResourceInvariants,
} from './guardrails';

/**
 * Input state required to execute a single deterministic workflow step.
 */
export interface StepExecutionInput {
  runId: string;
  template: WorkflowTemplate;
  nodes: WorkflowNode[];
  activeNodeId: string;
  phase: EnginePhase;
  raidIndex: number;
  iteration: number;
  raidsCompleted: number;
  resources: ResourceSnapshot;
  currentBase: EnemyBase | null;
  guardrails: SafetyGuardrails;
  evaluatorCode: string;
  checkpointsKey?: string;
}

/**
 * Deterministic outcome produced by executing a single workflow step.
 */
export interface StepExecutionOutput {
  nextNodeId: string;
  nextPhase: EnginePhase;
  nextRaidIndex: number;
  nextIteration: number;
  nextRaidsCompleted: number;
  nextResources: ResourceSnapshot;
  nextBase: EnemyBase | null;
  nodeStates: Record<string, NodeRuntimeState>;
  logEntry: RaidLogEntry;
  announcement: string;
  skippedByIdempotency: boolean;
}

/**
 * Builds an idle runtime state map keyed by workflow node ID.
 *
 * @param nodes - Array of workflow nodes in the active graph.
 * @returns Record mapping each node ID to `'idle'`.
 */
export function buildIdleNodeStates(nodes: WorkflowNode[]): Record<string, NodeRuntimeState> {
  const states: Record<string, NodeRuntimeState> = {};
  for (const node of nodes) {
    states[node.id] = 'idle';
  }
  return states;
}

/**
 * Executes a single workflow node transition with step-level checkpointing,
 * idempotency deduplication, sandboxed condition evaluation, and reducer-level
 * Zero-Gem-Spend circuit breaker enforcement.
 *
 * @param input - Current engine state and configuration snapshot.
 * @returns Promise resolving to the deterministic next engine state and log entry.
 */
export async function executeWorkflowStep(
  input: StepExecutionInput
): Promise<StepExecutionOutput> {
  const {
    runId,
    template,
    nodes,
    activeNodeId,
    phase,
    raidIndex,
    iteration,
    raidsCompleted,
    resources,
    currentBase,
    guardrails,
    evaluatorCode,
    checkpointsKey = STORAGE_KEYS.CHECKPOINTS,
  } = input;

  const currentNode = nodes.find((n) => n.id === activeNodeId) ?? nodes[0];
  const actionTag = currentNode.config.stepActionTag ?? 'VERIFY_ARMY';
  const idempotencyKey = buildIdempotencyKey(runId, raidIndex, currentNode.id, iteration);

  // Idempotency Check: Never re-execute or double-count an already-DONE checkpoint
  if (isCheckpointDone(idempotencyKey, checkpointsKey)) {
    const existingCps = readCheckpoints(checkpointsKey);
    const existingCp = existingCps.find((c) => c.idempotency_key === idempotencyKey)!;
    const outEdge = template.edges.find((e) => e.from === currentNode.id);
    const nextNodeId = outEdge ? outEdge.to : nodes[0].id;

    const states = buildIdleNodeStates(nodes);
    states[currentNode.id] = 'done';
    if (phase === 'RUNNING') {
      states[nextNodeId] = 'running';
    }

    const message = `Idempotency guard skipped already-DONE step (${idempotencyKey}). Zero duplicate loot.`;
    return {
      nextNodeId,
      nextPhase: phase,
      nextRaidIndex: raidIndex,
      nextIteration: iteration,
      nextRaidsCompleted: raidsCompleted,
      nextResources: resources,
      nextBase: currentBase,
      nodeStates: states,
      logEntry: {
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        raid_index: raidIndex,
        step_id: currentNode.id,
        node_title: currentNode.title,
        gold_gained: 0,
        elixir_gained: 0,
        trophy_delta: 0,
        destruction_pct: 0,
        stars: 0,
        status: 'RECOVERED',
        message,
        timestamp: Date.now(),
        idempotency_key: idempotencyKey,
        checkpoint_snapshot: existingCp,
      },
      announcement: message,
      skippedByIdempotency: true,
    };
  }

  // Persist PENDING checkpoint prior to mutating state
  const pendingCheckpoint: ExecutionCheckpoint = {
    run_id: runId,
    step_id: currentNode.id,
    node_label: currentNode.title,
    status: 'PENDING',
    raid_index: raidIndex,
    iteration,
    idempotency_key: idempotencyKey,
    timestamp: Date.now(),
    resources: { ...resources },
    base: currentBase
      ? {
          id: currentBase.id,
          villageName: currentBase.villageName,
          thLevel: currentBase.thLevel,
          gold: currentBase.gold,
          elixir: currentBase.elixir,
          trophyOffer: currentBase.trophyOffer,
          isDead: currentBase.isDead,
          thExposed: currentBase.thExposed,
        }
      : null,
  };
  upsertCheckpoint(pendingCheckpoint, checkpointsKey);

  let nextNodeId = currentNode.id;
  let candidateResources: ResourceSnapshot = { ...resources };
  let nextBase = currentBase;
  let nextRaidIndex = raidIndex;
  let nextIteration = iteration;
  let nextRaidsCompleted = raidsCompleted;
  let nextPhase: EnginePhase = phase === 'IDLE' ? 'PAUSED' : phase;

  let goldDelta = 0;
  let elixirDelta = 0;
  let trophyDelta = 0;
  let destructionPct = 0;
  let stars = 0;
  let logStatus: RaidLogEntry['status'] = 'SUCCESS';
  let logMessage = `Completed ${currentNode.title}.`;

  if (actionTag === 'VERIFY_ARMY') {
    const gemRequested = currentNode.config.gemCostAttempt ?? 0;
    const gemCheck = checkGemSpendGuardrail(gemRequested, currentNode.title, guardrails);
    if (!gemCheck.allowed) {
      logStatus = 'SAFETY_BLOCKED';
      logMessage = gemCheck.reason;
      nextPhase = 'PAUSED';
    } else {
      candidateResources = {
        ...candidateResources,
        gems: Math.max(0, candidateResources.gems - gemCheck.gemsSpent),
        armyReadiness: SIMULATION.FULL_ARMY_READINESS,
      };
      const edge = template.edges.find((e) => e.from === currentNode.id);
      nextNodeId = edge ? edge.to : nodes[1].id;
      logMessage = 'Verified 100% army camps & spells ready (0 Gems spent).';
    }
  } else if (actionTag === 'SEARCH_MATCH') {
    const forceRich = iteration % 2 === 0;
    nextBase = generateEnemyBase(forceRich);
    const edge = template.edges.find((e) => e.from === currentNode.id);
    nextNodeId = edge ? edge.to : nodes[2].id;
    logMessage = `Scouted ${nextBase.villageName} (TH${nextBase.thLevel} · ${
      nextBase.isDead ? 'Dead Base' : 'Active'
    } · ${Math.round((nextBase.gold + nextBase.elixir) / 1000)}k loot).`;
  } else if (actionTag === 'EVALUATE_BASE') {
    const baseToEval = nextBase ?? generateEnemyBase(true);
    nextBase = baseToEval;
    const ctx = buildSandboxContext(baseToEval, candidateResources, guardrails);
    const evalRes = await evaluateConditionInSandbox(
      evaluatorCode,
      ctx,
      TIMING.SANDBOX_TIMEOUT_MS
    );

    if (!evalRes.ok) {
      logStatus = 'SAFETY_BLOCKED';
      logMessage = evalRes.timedOut
        ? `Sandbox timeout (${evalRes.durationMs}ms): Infinite loop terminated safely.`
        : `Sandbox blocked: ${evalRes.error ?? 'Invalid condition script.'}`;
      nextPhase = 'PAUSED';

      const blockedCp: ExecutionCheckpoint = {
        ...pendingCheckpoint,
        status: 'DONE',
        timestamp: Date.now(),
        outcome_note: logMessage,
      };
      upsertCheckpoint(blockedCp, checkpointsKey);

      const states = buildIdleNodeStates(nodes);
      states[currentNode.id] = 'blocked';

      return {
        nextNodeId: currentNode.id,
        nextPhase,
        nextRaidIndex,
        nextIteration,
        nextRaidsCompleted,
        nextResources: candidateResources,
        nextBase,
        nodeStates: states,
        logEntry: {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          raid_index: raidIndex,
          step_id: currentNode.id,
          node_title: currentNode.title,
          gold_gained: 0,
          elixir_gained: 0,
          trophy_delta: 0,
          destruction_pct: 0,
          stars: 0,
          status: logStatus,
          message: logMessage,
          timestamp: Date.now(),
          idempotency_key: idempotencyKey,
          checkpoint_snapshot: blockedCp,
        },
        announcement: logMessage,
        skippedByIdempotency: false,
      };
    }

    if (evalRes.result) {
      const yesEdge = template.edges.find(
        (e) => e.from === currentNode.id && e.branch === 'yes'
      );
      nextNodeId = yesEdge ? yesEdge.to : nodes[3].id;
      logMessage = `Predicate matched (${evalRes.durationMs}ms) -> Yes: Deploy Army.`;
    } else {
      const noEdge = template.edges.find(
        (e) => e.from === currentNode.id && e.branch === 'no'
      );
      nextNodeId = noEdge ? noEdge.to : nodes[1].id;
      nextIteration += 1;
      logStatus = 'SKIPPED';
      logMessage = `Predicate returned false (${evalRes.durationMs}ms) -> No: Click Next.`;
    }
  } else if (actionTag === 'DEPLOY_ARMY') {
    const target = nextBase ?? generateEnemyBase(true);
    const lootEfficiency = target.isDead
      ? SIMULATION.DEAD_BASE_LOOT_EFFICIENCY
      : SIMULATION.ACTIVE_BASE_LOOT_EFFICIENCY;
    goldDelta = Math.round(target.gold * lootEfficiency);
    elixirDelta = Math.round(target.elixir * lootEfficiency);

    if (template.id === 'trophy-push-safe') {
      stars = target.thExposed || target.isDead ? 2 : 1;
      trophyDelta = Math.round(
        target.trophyOffer *
          (stars === 2
            ? SIMULATION.TROPHY_PUSH_TWO_STAR_RATIO
            : SIMULATION.TROPHY_PUSH_ONE_STAR_RATIO)
      );
      destructionPct =
        stars === 2
          ? SIMULATION.TWO_STAR_DESTRUCTION_PCT
          : SIMULATION.ONE_STAR_DESTRUCTION_PCT;
    } else {
      const win = target.isDead && Math.random() > 0.25;
      stars = win ? 1 : 0;
      trophyDelta = win
        ? Math.round(target.trophyOffer * SIMULATION.DEAD_BASE_WIN_TROPHY_RATIO)
        : SIMULATION.DEAD_BASE_LOSS_TROPHY_DELTA;
      destructionPct = win
        ? SIMULATION.FARM_WIN_DESTRUCTION_PCT
        : SIMULATION.FARM_LOSS_DESTRUCTION_PCT;
    }

    candidateResources = {
      ...candidateResources,
      gold: candidateResources.gold + goldDelta,
      elixir: candidateResources.elixir + elixirDelta,
      trophies: Math.max(0, candidateResources.trophies + trophyDelta),
      armyReadiness: SIMULATION.POST_RAID_ARMY_READINESS,
    };
    nextRaidsCompleted += 1;

    const edge = template.edges.find((e) => e.from === currentNode.id);
    nextNodeId = edge ? edge.to : nodes[4].id;
    logMessage = `Deployed ${
      currentNode.config.deploymentPattern ?? 'BARCH_PERIMETER'
    } -> ${destructionPct}% (${stars}★).`;
  } else if (actionTag === 'RETURN_DUMP_WALLS') {
    const threshold =
      currentNode.config.wallDumpThreshold ?? SIMULATION.DEFAULT_WALL_DUMP_THRESHOLD;
    let dumped = 0;
    if (candidateResources.gold > threshold) {
      candidateResources.gold -= SIMULATION.WALL_UPGRADE_COST;
      candidateResources.wallsUpgraded += 1;
      dumped += 1;
    }
    if (candidateResources.elixir > threshold) {
      candidateResources.elixir -= SIMULATION.WALL_UPGRADE_COST;
      candidateResources.wallsUpgraded += 1;
      dumped += 1;
    }
    candidateResources.armyReadiness = SIMULATION.FULL_ARMY_READINESS;
    const edge = template.edges.find((e) => e.from === currentNode.id);
    nextNodeId = edge ? edge.to : nodes[5].id;
    logMessage =
      dumped > 0
        ? `Returned home & upgraded ${dumped} wall segment(s) with overflow loot.`
        : 'Returned home, retrained army (100%), and banked raid loot.';
  } else if (actionTag === 'LOOP_CHECK') {
    const loopDecision = checkLoopGuardrails(
      nextRaidsCompleted,
      candidateResources,
      guardrails
    );
    if (!loopDecision.canContinue) {
      nextPhase =
        loopDecision.haltReason === 'MIN_TROPHY_FLOOR' ? 'GUARDRAIL_HALTED' : 'COMPLETED';
      logStatus =
        loopDecision.haltReason === 'MIN_TROPHY_FLOOR' ? 'HALTED' : 'SUCCESS';
      logMessage = loopDecision.message;
    } else {
      nextRaidIndex += 1;
      nextIteration += 1;
      const edge = template.edges.find((e) => e.from === currentNode.id);
      nextNodeId = edge ? edge.to : nodes[0].id;
      logMessage = loopDecision.message;
    }
  }

  // Reducer-level Zero-Gem-Spend circuit breaker invariant check
  const { safeResources, gemViolationBlocked } = enforceResourceInvariants(
    resources,
    candidateResources,
    guardrails
  );
  if (gemViolationBlocked) {
    logStatus = 'SAFETY_BLOCKED';
    logMessage = 'Reducer-level Zero-Gem-Spend invariant prevented unauthorized gem deduction.';
    nextPhase = 'PAUSED';
  }

  const doneCheckpoint: ExecutionCheckpoint = {
    ...pendingCheckpoint,
    status: 'DONE',
    timestamp: Date.now(),
    resources: safeResources,
    base: nextBase
      ? {
          id: nextBase.id,
          villageName: nextBase.villageName,
          thLevel: nextBase.thLevel,
          gold: nextBase.gold,
          elixir: nextBase.elixir,
          trophyOffer: nextBase.trophyOffer,
          isDead: nextBase.isDead,
          thExposed: nextBase.thExposed,
        }
      : null,
    outcome_note: logMessage,
  };
  upsertCheckpoint(doneCheckpoint, checkpointsKey);

  const states = buildIdleNodeStates(nodes);
  states[currentNode.id] =
    logStatus === 'HALTED' || logStatus === 'SAFETY_BLOCKED' ? 'blocked' : 'done';
  if (nextPhase === 'RUNNING') {
    states[nextNodeId] = 'running';
  }

  return {
    nextNodeId,
    nextPhase,
    nextRaidIndex,
    nextIteration,
    nextRaidsCompleted,
    nextResources: safeResources,
    nextBase,
    nodeStates: states,
    logEntry: {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      raid_index: raidIndex,
      step_id: currentNode.id,
      node_title: currentNode.title,
      gold_gained: goldDelta,
      elixir_gained: elixirDelta,
      trophy_delta: trophyDelta,
      destruction_pct: destructionPct,
      stars,
      status: logStatus,
      message: logMessage,
      timestamp: Date.now(),
      idempotency_key: idempotencyKey,
      checkpoint_snapshot: doneCheckpoint,
    },
    announcement: logMessage,
    skippedByIdempotency: false,
  };
}

/**
 * Evaluates and applies a manual or simulated Gem-spend attempt through both the
 * UI guardrail check and the reducer-level invariant enforcer.
 *
 * @param params - Current resources, guardrails, and run coordinates.
 * @returns Updated resources, permission status, and audit log entry.
 */
export function applyGemSpendAction(params: {
  runId: string;
  raidIndex: number;
  stepId: string;
  iteration: number;
  requestedGems: number;
  actionDescription: string;
  resources: ResourceSnapshot;
  guardrails: SafetyGuardrails;
}): {
  allowed: boolean;
  nextResources: ResourceSnapshot;
  logEntry: RaidLogEntry;
} {
  const decision = checkGemSpendGuardrail(
    params.requestedGems,
    params.actionDescription,
    params.guardrails
  );
  const candidateResources: ResourceSnapshot = decision.allowed
    ? {
        ...params.resources,
        gems: Math.max(0, params.resources.gems - decision.gemsSpent),
        armyReadiness: SIMULATION.FULL_ARMY_READINESS,
      }
    : { ...params.resources };

  const { safeResources, gemViolationBlocked } = enforceResourceInvariants(
    params.resources,
    candidateResources,
    params.guardrails
  );

  const allowed = decision.allowed && !gemViolationBlocked;
  const idempotencyKey = buildIdempotencyKey(
    params.runId,
    params.raidIndex,
    params.stepId,
    params.iteration
  );
  const snapshot: ExecutionCheckpoint = {
    run_id: params.runId,
    step_id: params.stepId,
    node_label: 'Gem Boost Interceptor Check',
    status: 'DONE',
    raid_index: params.raidIndex,
    iteration: params.iteration,
    idempotency_key: idempotencyKey,
    timestamp: Date.now(),
    resources: safeResources,
    base: null,
    outcome_note: decision.reason,
  };

  return {
    allowed,
    nextResources: safeResources,
    logEntry: {
      id: `log-gem-${Date.now()}`,
      raid_index: params.raidIndex,
      step_id: params.stepId,
      node_title: 'Zero-Gem-Spend Circuit Breaker',
      gold_gained: 0,
      elixir_gained: 0,
      trophy_delta: 0,
      destruction_pct: 0,
      stars: 0,
      status: allowed ? 'SUCCESS' : 'SAFETY_BLOCKED',
      message: decision.reason,
      timestamp: Date.now(),
      idempotency_key: idempotencyKey,
      checkpoint_snapshot: snapshot,
    },
  };
}
