import { useCallback, useEffect, useRef, useState } from 'react';
import {
  INITIAL_GUARDRAILS,
  INITIAL_RESOURCES,
  LIMITS,
  RETENTION,
  TIMING,
} from '../config/constants';
import { DEFAULT_DEAD_BASE_EVALUATOR, STARTER_TEMPLATES } from '../data/templates';
import { validateGuardrails, validateTemplateId } from '../security/validators';
import {
  EnemyBase,
  EnginePhase,
  ExecutionCheckpoint,
  NodeRuntimeState,
  PersistedEngineState,
  RaidLogEntry,
  ResourceSnapshot,
  SafetyGuardrails,
  WorkflowNode,
} from '../types/workflow';
import {
  buildIdempotencyKey,
  clearCheckpoints,
  clearEngineState,
  computeRecoveryPlan,
  createRunId,
  loadEngineState,
  saveEngineState,
} from './checkpointStore';
import {
  applyGemSpendAction,
  buildIdleNodeStates,
  executeWorkflowStep,
} from './workflowEngine';

const ALLOWED_TEMPLATE_IDS = STARTER_TEMPLATES.map((t) => t.id);

interface HydratedEngineBoot {
  templateId: string;
  nodes: WorkflowNode[];
  selectedNodeId: string;
  activeNodeId: string;
  nodeStates: Record<string, NodeRuntimeState>;
  runId: string;
  phase: EnginePhase;
  raidIndex: number;
  iteration: number;
  raidsCompleted: number;
  resources: ResourceSnapshot;
  currentBase: EnemyBase | null;
  guardrails: SafetyGuardrails;
  evaluatorCode: string;
  logs: RaidLogEntry[];
  recoveryBanner: string | null;
  announcement: string;
  shouldAutoResume: boolean;
}

/**
 * Clones template nodes deeply enough so dragging or config edits never mutate starter templates.
 *
 * @param nodes - Source workflow nodes.
 * @returns Cloned workflow node array.
 */
function cloneNodes(nodes: WorkflowNode[]): WorkflowNode[] {
  return nodes.map((n) => ({ ...n, config: { ...n.config } }));
}

/**
 * Hydrates initial engine state synchronously from `localStorage` checkpoints
 * on boot without triggering cascading effect renders.
 *
 * @returns Initialized engine boot state and auto-resume flag.
 */
function hydrateInitialEngineState(): HydratedEngineBoot {
  const defaultTemplate = STARTER_TEMPLATES[0];
  const defaultNodes = cloneNodes(defaultTemplate.nodes);
  const fallback: HydratedEngineBoot = {
    templateId: defaultTemplate.id,
    nodes: defaultNodes,
    selectedNodeId: defaultNodes[2].id,
    activeNodeId: defaultNodes[0].id,
    nodeStates: buildIdleNodeStates(defaultNodes),
    runId: createRunId(),
    phase: 'IDLE',
    raidIndex: 1,
    iteration: 1,
    raidsCompleted: 0,
    resources: { ...INITIAL_RESOURCES },
    currentBase: null,
    guardrails: { ...INITIAL_GUARDRAILS },
    evaluatorCode: DEFAULT_DEAD_BASE_EVALUATOR,
    logs: [],
    recoveryBanner: null,
    announcement: 'ClashFlow engine ready.',
    shouldAutoResume: false,
  };

  const saved = loadEngineState(ALLOWED_TEMPLATE_IDS);
  if (!saved) return fallback;

  const tpl =
    STARTER_TEMPLATES.find((t) => t.id === saved.template_id) ?? STARTER_TEMPLATES[0];
  const hydratedNodes = cloneNodes(tpl.nodes);
  const plan = computeRecoveryPlan(saved.run_id, hydratedNodes[0].id);
  const shouldResume =
    saved.phase === 'RUNNING' ||
    saved.phase === 'CRASH_RECOVERING' ||
    saved.phase === 'CONNECTION_LOST';

  if (plan.hasRecoverableRun && (saved.phase !== 'IDLE' || saved.logs.length > 0)) {
    const resumeNodeId = plan.resumeStepId || saved.current_step_id;
    const nextStates = buildIdleNodeStates(hydratedNodes);
    nextStates[resumeNodeId] = shouldResume ? 'recovering' : 'paused';

    return {
      templateId: tpl.id,
      nodes: hydratedNodes,
      selectedNodeId: hydratedNodes[2].id,
      activeNodeId: resumeNodeId,
      nodeStates: nextStates,
      runId: saved.run_id,
      phase: shouldResume ? 'PAUSED' : saved.phase,
      raidIndex: plan.raidIndex,
      iteration: plan.iteration,
      raidsCompleted: saved.raids_completed,
      resources: saved.resources,
      currentBase: saved.current_base,
      guardrails: saved.guardrails,
      evaluatorCode: saved.custom_evaluator_code || DEFAULT_DEAD_BASE_EVALUATOR,
      logs: saved.logs,
      recoveryBanner: shouldResume
        ? `Auto-recovered run ${saved.run_id} at Raid #${plan.raidIndex} · skipped ${plan.skippedDoneCount} DONE checkpoint(s) without duplicate loot.`
        : null,
      announcement: shouldResume
        ? 'Recovered interrupted workflow run from checkpoints.'
        : 'Restored saved workflow session.',
      shouldAutoResume: shouldResume,
    };
  }

  return {
    ...fallback,
    templateId: tpl.id,
    nodes: hydratedNodes,
    runId: saved.run_id,
    resources: saved.resources,
    currentBase: saved.current_base,
    guardrails: saved.guardrails,
    evaluatorCode: saved.custom_evaluator_code || DEFAULT_DEAD_BASE_EVALUATOR,
    logs: saved.logs,
  };
}

/**
 * Custom React hook encapsulating ClashFlow's fault-tolerant workflow state machine,
 * step-level checkpoint persistence, crash recovery, connection-lost anomaly handling,
 * and Hard Safety Guardrail enforcement.
 *
 * @returns Full reactive workflow state and accessible control callbacks.
 */
export function useWorkflowEngine() {
  const [bootState] = useState<HydratedEngineBoot>(() => hydrateInitialEngineState());

  const [templateId, setTemplateId] = useState<string>(bootState.templateId);
  const [nodes, setNodes] = useState<WorkflowNode[]>(bootState.nodes);
  const [selectedNodeId, setSelectedNodeId] = useState<string>(bootState.selectedNodeId);
  const [activeNodeId, setActiveNodeId] = useState<string>(bootState.activeNodeId);
  const [nodeStates, setNodeStates] = useState<Record<string, NodeRuntimeState>>(
    bootState.nodeStates
  );

  const [runId, setRunId] = useState<string>(bootState.runId);
  const [phase, setPhase] = useState<EnginePhase>(bootState.phase);
  const [raidIndex, setRaidIndex] = useState<number>(bootState.raidIndex);
  const [iteration, setIteration] = useState<number>(bootState.iteration);
  const [raidsCompleted, setRaidsCompleted] = useState<number>(bootState.raidsCompleted);

  const [resources, setResources] = useState<ResourceSnapshot>(bootState.resources);
  const [currentBase, setCurrentBase] = useState<EnemyBase | null>(bootState.currentBase);
  const [guardrails, setGuardrailsState] = useState<SafetyGuardrails>(bootState.guardrails);
  const [evaluatorCode, setEvaluatorCode] = useState<string>(bootState.evaluatorCode);
  const [logs, setLogs] = useState<RaidLogEntry[]>(bootState.logs);

  const [recoveryBanner, setRecoveryBanner] = useState<string | null>(
    bootState.recoveryBanner
  );
  const [announcement, setAnnouncement] = useState<string>(bootState.announcement);
  const [reconnectCountdown, setReconnectCountdown] = useState<number | null>(null);

  const wasRunningBeforeChaosRef = useRef<boolean>(false);
  const stepLockRef = useRef<boolean>(false);

  const activeTemplate =
    STARTER_TEMPLATES.find((t) => t.id === templateId) ?? STARTER_TEMPLATES[0];

  const persistSnapshot = useCallback(
    (overrides?: Partial<PersistedEngineState>) => {
      const state: PersistedEngineState = {
        run_id: overrides?.run_id ?? runId,
        template_id: overrides?.template_id ?? templateId,
        phase: overrides?.phase ?? phase,
        current_step_id: overrides?.current_step_id ?? activeNodeId,
        raid_index: overrides?.raid_index ?? raidIndex,
        iteration: overrides?.iteration ?? iteration,
        raids_completed: overrides?.raids_completed ?? raidsCompleted,
        total_gold_looted: 0,
        total_elixir_looted: 0,
        resources: overrides?.resources ?? resources,
        current_base: overrides?.current_base !== undefined ? overrides.current_base : currentBase,
        guardrails: overrides?.guardrails ?? guardrails,
        logs: overrides?.logs ?? logs,
        custom_evaluator_code: overrides?.custom_evaluator_code ?? evaluatorCode,
        updated_at: Date.now(),
      };
      saveEngineState(state);
    },
    [
      activeNodeId,
      currentBase,
      evaluatorCode,
      guardrails,
      iteration,
      logs,
      phase,
      raidIndex,
      raidsCompleted,
      resources,
      runId,
      templateId,
    ]
  );

  // Schedule auto-resume after reload if the persisted run was active
  useEffect(() => {
    if (!bootState.shouldAutoResume) return;
    const resumeTimer = globalThis.setTimeout(() => {
      setPhase('RUNNING');
    }, TIMING.PAGE_RELOAD_RESUME_DELAY_MS);
    return () => globalThis.clearTimeout(resumeTimer);
  }, [bootState.shouldAutoResume]);

  const executeSingleStep = useCallback(async () => {
    if (stepLockRef.current) return;
    stepLockRef.current = true;

    try {
      setNodeStates((prev) => ({
        ...prev,
        [activeNodeId]: 'running',
      }));

      const outcome = await executeWorkflowStep({
        runId,
        template: activeTemplate,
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
      });

      const nextLogs = [outcome.logEntry, ...logs].slice(0, RETENTION.MAX_LOG_ENTRIES);

      setResources(outcome.nextResources);
      setCurrentBase(outcome.nextBase);
      setRaidIndex(outcome.nextRaidIndex);
      setIteration(outcome.nextIteration);
      setRaidsCompleted(outcome.nextRaidsCompleted);
      setLogs(nextLogs);
      setActiveNodeId(outcome.nextNodeId);
      setNodeStates(outcome.nodeStates);
      setPhase(outcome.nextPhase);
      setRecoveryBanner(null);
      setAnnouncement(outcome.announcement);

      persistSnapshot({
        phase: outcome.nextPhase,
        current_step_id: outcome.nextNodeId,
        raid_index: outcome.nextRaidIndex,
        iteration: outcome.nextIteration,
        raids_completed: outcome.nextRaidsCompleted,
        resources: outcome.nextResources,
        current_base: outcome.nextBase,
        logs: nextLogs,
      });
    } finally {
      stepLockRef.current = false;
    }
  }, [
    activeNodeId,
    activeTemplate,
    currentBase,
    evaluatorCode,
    guardrails,
    iteration,
    logs,
    nodes,
    persistSnapshot,
    phase,
    raidIndex,
    raidsCompleted,
    resources,
    runId,
  ]);

  // Continuous execution loop when RUNNING
  useEffect(() => {
    if (phase !== 'RUNNING') return;
    const timer = globalThis.setTimeout(() => {
      void executeSingleStep();
    }, TIMING.STEP_PACING_MS);
    return () => globalThis.clearTimeout(timer);
  }, [phase, activeNodeId, iteration, raidIndex, executeSingleStep]);

  const dismissConnectionLost = useCallback(() => {
    const resumeTarget = wasRunningBeforeChaosRef.current ? 'RUNNING' : 'PAUSED';
    setReconnectCountdown(null);
    setPhase(resumeTarget);
    setNodeStates((prev) => ({
      ...prev,
      [activeNodeId]: resumeTarget === 'RUNNING' ? 'running' : 'paused',
    }));

    const idempotencyKey = buildIdempotencyKey(runId, raidIndex, activeNodeId, iteration);
    const snapshot: ExecutionCheckpoint = {
      run_id: runId,
      step_id: activeNodeId,
      node_label: nodes.find((n) => n.id === activeNodeId)?.title ?? activeNodeId,
      status: 'PENDING',
      raid_index: raidIndex,
      iteration,
      idempotency_key: idempotencyKey,
      timestamp: Date.now(),
      resources: { ...resources },
      base: null,
      outcome_note: 'Connection restored and workflow resumed.',
    };

    const restoredLog: RaidLogEntry = {
      id: `log-reconn-${Date.now()}`,
      raid_index: raidIndex,
      step_id: activeNodeId,
      node_title: 'Connection Restored',
      gold_gained: 0,
      elixir_gained: 0,
      trophy_delta: 0,
      destruction_pct: 0,
      stars: 0,
      status: 'RECOVERED',
      message: `Reconnected cleanly and resumed at Raid #${raidIndex} (${activeNodeId}).`,
      timestamp: Date.now(),
      idempotency_key: idempotencyKey,
      checkpoint_snapshot: snapshot,
    };
    setLogs((prev) => [restoredLog, ...prev].slice(0, RETENTION.MAX_LOG_ENTRIES));
    setAnnouncement('Connection restored. Workflow resumed.');
  }, [activeNodeId, iteration, nodes, raidIndex, resources, runId]);

  // Connection Lost auto-detection & reconnect interval
  useEffect(() => {
    if (phase !== 'CONNECTION_LOST') return;
    const interval = globalThis.setInterval(() => {
      setReconnectCountdown((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          globalThis.clearInterval(interval);
          dismissConnectionLost();
          return null;
        }
        return prev - 1;
      });
    }, TIMING.RECONNECT_TICK_MS);
    return () => globalThis.clearInterval(interval);
  }, [phase, dismissConnectionLost]);

  const startOrResume = useCallback(() => {
    if (phase === 'COMPLETED' || phase === 'GUARDRAIL_HALTED') {
      const freshRun = createRunId();
      setRunId(freshRun);
      setRaidIndex(1);
      setIteration(1);
      setRaidsCompleted(0);
      setActiveNodeId(nodes[0].id);
      setNodeStates({ ...buildIdleNodeStates(nodes), [nodes[0].id]: 'running' });
      setRecoveryBanner(null);
      setPhase('RUNNING');
      setAnnouncement('Started new raid automation cycle.');
      return;
    }

    setRecoveryBanner(null);
    setNodeStates((prev) => ({ ...prev, [activeNodeId]: 'running' }));
    setPhase('RUNNING');
    setAnnouncement('Workflow execution running.');
  }, [activeNodeId, nodes, phase]);

  const pause = useCallback(() => {
    setPhase('PAUSED');
    setNodeStates((prev) => ({ ...prev, [activeNodeId]: 'paused' }));
    persistSnapshot({ phase: 'PAUSED' });
    setAnnouncement('Workflow paused.');
  }, [activeNodeId, persistSnapshot]);

  const stepOnce = useCallback(() => {
    void executeSingleStep();
  }, [executeSingleStep]);

  const resetAll = useCallback(() => {
    clearCheckpoints();
    clearEngineState();
    const tpl = STARTER_TEMPLATES.find((t) => t.id === templateId) ?? STARTER_TEMPLATES[0];
    const freshNodes = cloneNodes(tpl.nodes);
    setNodes(freshNodes);
    setRunId(createRunId());
    setPhase('IDLE');
    setRaidIndex(1);
    setIteration(1);
    setRaidsCompleted(0);
    setResources({ ...INITIAL_RESOURCES });
    setCurrentBase(null);
    setLogs([]);
    setActiveNodeId(freshNodes[0].id);
    setNodeStates(buildIdleNodeStates(freshNodes));
    setRecoveryBanner(null);
    setReconnectCountdown(null);
    setAnnouncement('Workflow and checkpoint store reset.');
  }, [templateId]);

  const simulateCrash = useCallback(() => {
    const canResume = phase === 'RUNNING' || phase === 'IDLE' || phase === 'PAUSED';
    wasRunningBeforeChaosRef.current = phase === 'RUNNING';

    setPhase('CRASH_RECOVERING');
    setReconnectCountdown(null);
    setCurrentBase(null);
    setNodeStates(buildIdleNodeStates(nodes));
    setRecoveryBanner(
      'Simulated hard crash! In-memory state wiped — recovering exact step from localStorage execution_checkpoints...'
    );
    setAnnouncement('Simulated hard crash triggered. Recovering from checkpoints.');

    globalThis.setTimeout(() => {
      const saved = loadEngineState(ALLOWED_TEMPLATE_IDS);
      const targetRunId = saved?.run_id ?? runId;
      const plan = computeRecoveryPlan(targetRunId, nodes[0].id);

      if (saved) {
        setResources(saved.resources);
        setCurrentBase(saved.current_base);
        setRaidsCompleted(saved.raids_completed);
      }

      setRaidIndex(plan.raidIndex);
      setIteration(plan.iteration);
      setActiveNodeId(plan.resumeStepId);

      const recoveredStates = buildIdleNodeStates(nodes);
      recoveredStates[plan.resumeStepId] = 'recovering';
      setNodeStates(recoveredStates);

      const cpSnapshot: ExecutionCheckpoint =
        plan.lastCheckpoint ?? {
          run_id: targetRunId,
          step_id: plan.resumeStepId,
          node_label: nodes.find((n) => n.id === plan.resumeStepId)?.title ?? plan.resumeStepId,
          status: 'PENDING',
          raid_index: plan.raidIndex,
          iteration: plan.iteration,
          idempotency_key: buildIdempotencyKey(
            targetRunId,
            plan.raidIndex,
            plan.resumeStepId,
            plan.iteration
          ),
          timestamp: Date.now(),
          resources: saved?.resources ?? resources,
          base: null,
        };

      const recoveryLog: RaidLogEntry = {
        id: `log-rec-${Date.now()}`,
        raid_index: plan.raidIndex,
        step_id: plan.resumeStepId,
        node_title: 'Crash Checkpoint Recovery',
        gold_gained: 0,
        elixir_gained: 0,
        trophy_delta: 0,
        destruction_pct: 0,
        stars: 0,
        status: 'RECOVERED',
        message: `Recovered from crash at Raid #${plan.raidIndex}. Skipped ${plan.skippedDoneCount} DONE checkpoint(s); 0 duplicate raids.`,
        timestamp: Date.now(),
        idempotency_key: cpSnapshot.idempotency_key,
        checkpoint_snapshot: cpSnapshot,
      };

      setLogs((prev) =>
        [recoveryLog, ...(saved?.logs ?? prev)].slice(0, RETENTION.MAX_LOG_ENTRIES)
      );
      setRecoveryBanner(
        `Recovered run ${targetRunId} at Raid #${plan.raidIndex} · Skipped ${plan.skippedDoneCount} DONE step(s) with 0 duplicate loot.`
      );
      setPhase(canResume && wasRunningBeforeChaosRef.current ? 'RUNNING' : 'PAUSED');
      setAnnouncement('Checkpoint recovery complete.');
    }, TIMING.CRASH_RECOVERY_DELAY_MS);
  }, [nodes, phase, resources, runId]);

  const injectConnectionLost = useCallback(() => {
    wasRunningBeforeChaosRef.current = phase === 'RUNNING';
    setReconnectCountdown(TIMING.RECONNECT_COUNTDOWN_SEC);
    setPhase('CONNECTION_LOST');
    setNodeStates((prev) => ({ ...prev, [activeNodeId]: 'paused' }));

    const idempotencyKey = buildIdempotencyKey(runId, raidIndex, activeNodeId, iteration);
    const snapshot: ExecutionCheckpoint = {
      run_id: runId,
      step_id: activeNodeId,
      node_label: nodes.find((n) => n.id === activeNodeId)?.title ?? activeNodeId,
      status: 'PENDING',
      raid_index: raidIndex,
      iteration,
      idempotency_key: idempotencyKey,
      timestamp: Date.now(),
      resources: { ...resources },
      base: null,
      outcome_note: 'Connection Lost blocking popup intercepted.',
    };

    const interruptLog: RaidLogEntry = {
      id: `log-conn-${Date.now()}`,
      raid_index: raidIndex,
      step_id: activeNodeId,
      node_title: 'Anomaly: Connection Lost',
      gold_gained: 0,
      elixir_gained: 0,
      trophy_delta: 0,
      destruction_pct: 0,
      stars: 0,
      status: 'INTERRUPTED',
      message: 'Connection Lost popup detected over canvas. Engine paused safely.',
      timestamp: Date.now(),
      idempotency_key: idempotencyKey,
      checkpoint_snapshot: snapshot,
    };
    setLogs((prev) => [interruptLog, ...prev].slice(0, RETENTION.MAX_LOG_ENTRIES));
    setAnnouncement('Connection Lost popup injected. Workflow paused safely.');
  }, [activeNodeId, iteration, nodes, phase, raidIndex, resources, runId]);

  const selectTemplate = useCallback((nextTplId: string) => {
    const validId = validateTemplateId(nextTplId, ALLOWED_TEMPLATE_IDS);
    const tpl = STARTER_TEMPLATES.find((t) => t.id === validId);
    if (!tpl) return;
    clearCheckpoints();
    clearEngineState();
    const freshNodes = cloneNodes(tpl.nodes);
    const condNode = freshNodes.find((n) => n.kind === 'condition');
    setTemplateId(tpl.id);
    setNodes(freshNodes);
    setSelectedNodeId(condNode?.id ?? freshNodes[0].id);
    setActiveNodeId(freshNodes[0].id);
    setNodeStates(buildIdleNodeStates(freshNodes));
    setEvaluatorCode(condNode?.config.code ?? DEFAULT_DEAD_BASE_EVALUATOR);
    setRunId(createRunId());
    setPhase('IDLE');
    setRaidIndex(1);
    setIteration(1);
    setRaidsCompleted(0);
    setCurrentBase(null);
    setRecoveryBanner(null);
    setReconnectCountdown(null);
    setLogs([]);
    setAnnouncement(`Loaded starter template: ${tpl.name}`);
  }, []);

  const moveNode = useCallback((nodeId: string, x: number, y: number) => {
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, x, y } : n)));
  }, []);

  const resetLayout = useCallback(() => {
    setNodes((prev) =>
      prev.map((n) => {
        const orig = activeTemplate.nodes.find((o) => o.id === n.id);
        return orig ? { ...n, x: orig.x, y: orig.y } : n;
      })
    );
  }, [activeTemplate.nodes]);

  const updateNodeConfig = useCallback(
    (nodeId: string, patch: Partial<WorkflowNode['config']>) => {
      setNodes((prev) =>
        prev.map((n) => (n.id === nodeId ? { ...n, config: { ...n.config, ...patch } } : n))
      );
    },
    []
  );

  const updateGuardrails = useCallback((next: Partial<SafetyGuardrails>) => {
    setGuardrailsState((prev) => validateGuardrails({ ...prev, ...next }));
  }, []);

  const testGemBoostAttempt = useCallback(() => {
    const result = applyGemSpendAction({
      runId,
      raidIndex,
      stepId: selectedNodeId,
      iteration,
      requestedGems: LIMITS.DEFAULT_GEM_BOOST_COST,
      actionDescription: 'Instant Train Army Boost',
      resources,
      guardrails,
    });

    setResources(result.nextResources);
    if (!result.allowed) {
      setNodeStates((prev) => ({ ...prev, [selectedNodeId]: 'blocked' }));
    }
    setLogs((prev) => [result.logEntry, ...prev].slice(0, RETENTION.MAX_LOG_ENTRIES));
    setAnnouncement(result.logEntry.message);
  }, [guardrails, iteration, raidIndex, resources, runId, selectedNodeId]);

  return {
    templateId,
    activeTemplate,
    nodes,
    selectedNodeId,
    setSelectedNodeId,
    activeNodeId,
    nodeStates,
    phase,
    raidIndex,
    resources,
    currentBase,
    guardrails,
    evaluatorCode,
    setEvaluatorCode,
    logs,
    recoveryBanner,
    announcement,
    reconnectCountdown,
    startOrResume,
    pause,
    stepOnce,
    resetAll,
    simulateCrash,
    injectConnectionLost,
    dismissConnectionLost,
    selectTemplate,
    moveNode,
    resetLayout,
    updateNodeConfig,
    updateGuardrails,
    testGemBoostAttempt,
  };
}
