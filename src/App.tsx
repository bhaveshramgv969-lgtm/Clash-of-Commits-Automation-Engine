import { useCallback, useEffect, useRef, useState } from 'react';
import { BattleCanvas } from './components/BattleCanvas';
import { ExecutionLogPanel } from './components/ExecutionLogPanel';
import { HeaderBar } from './components/HeaderBar';
import { NodeInspectorPanel } from './components/NodeInspectorPanel';
import { StepReplayDrawer } from './components/StepReplayDrawer';
import { VerificationModal } from './components/VerificationModal';
import { WorkflowCanvas } from './components/WorkflowCanvas';
import {
  DEFAULT_DEAD_BASE_EVALUATOR,
  generateEnemyBase,
  STARTER_TEMPLATES,
} from './data/templates';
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
} from './types/workflow';
import {
  buildIdempotencyKey,
  clearCheckpoints,
  clearEngineState,
  computeRecoveryPlan,
  createRunId,
  INITIAL_GUARDRAILS,
  INITIAL_RESOURCES,
  isCheckpointDone,
  loadEngineState,
  readCheckpoints,
  saveEngineState,
  upsertCheckpoint,
} from './utils/checkpointStore';
import { checkGemSpendGuardrail, checkLoopGuardrails } from './utils/guardrails';
import { buildSandboxContext, evaluateConditionInSandbox } from './utils/sandboxEvaluator';

function cloneNodes(nodes: WorkflowNode[]): WorkflowNode[] {
  return nodes.map((n) => ({ ...n, config: { ...n.config } }));
}

function buildIdleStates(nodes: WorkflowNode[]): Record<string, NodeRuntimeState> {
  const states: Record<string, NodeRuntimeState> = {};
  for (const n of nodes) states[n.id] = 'idle';
  return states;
}

export default function App() {
  const initialTemplate = STARTER_TEMPLATES[0];

  const [templateId, setTemplateId] = useState<string>(initialTemplate.id);
  const [nodes, setNodes] = useState<WorkflowNode[]>(() => cloneNodes(initialTemplate.nodes));
  const [selectedNodeId, setSelectedNodeId] = useState<string>(initialTemplate.nodes[2].id);
  const [activeNodeId, setActiveNodeId] = useState<string>(initialTemplate.nodes[0].id);
  const [nodeStates, setNodeStates] = useState<Record<string, NodeRuntimeState>>(() =>
    buildIdleStates(initialTemplate.nodes)
  );

  const [runId, setRunId] = useState<string>(() => createRunId());
  const [phase, setPhase] = useState<EnginePhase>('IDLE');
  const [raidIndex, setRaidIndex] = useState<number>(1);
  const [iteration, setIteration] = useState<number>(1);
  const [raidsCompleted, setRaidsCompleted] = useState<number>(0);

  const [resources, setResources] = useState<ResourceSnapshot>(() => ({ ...INITIAL_RESOURCES }));
  const [currentBase, setCurrentBase] = useState<EnemyBase | null>(null);
  const [guardrails, setGuardrails] = useState<SafetyGuardrails>(() => ({
    ...INITIAL_GUARDRAILS,
  }));
  const [evaluatorCode, setEvaluatorCode] = useState<string>(DEFAULT_DEAD_BASE_EVALUATOR);
  const [logs, setLogs] = useState<RaidLogEntry[]>([]);

  const [replayEntry, setReplayEntry] = useState<RaidLogEntry | null>(null);
  const [verificationOpen, setVerificationOpen] = useState<boolean>(false);
  const [recoveryBanner, setRecoveryBanner] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string>('ClashFlow engine ready.');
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

  // Hydrate & auto-recover interrupted state on page load / refresh
  useEffect(() => {
    const saved = loadEngineState();
    if (!saved) return;

    const tpl =
      STARTER_TEMPLATES.find((t) => t.id === saved.template_id) ?? STARTER_TEMPLATES[0];
    setTemplateId(tpl.id);
    setNodes(cloneNodes(tpl.nodes));
    setRunId(saved.run_id);
    setResources(saved.resources);
    setCurrentBase(saved.current_base);
    setGuardrails(saved.guardrails);
    setEvaluatorCode(saved.custom_evaluator_code);
    setLogs(saved.logs ?? []);

    const plan = computeRecoveryPlan(saved.run_id, tpl.nodes[0].id);
    const shouldResume =
      saved.phase === 'RUNNING' ||
      saved.phase === 'CRASH_RECOVERING' ||
      saved.phase === 'CONNECTION_LOST';

    if (plan.hasRecoverableRun && (saved.phase !== 'IDLE' || saved.logs.length > 0)) {
      const resumeNodeId = plan.resumeStepId || saved.current_step_id;
      setActiveNodeId(resumeNodeId);
      setRaidIndex(plan.raidIndex);
      setIteration(plan.iteration);
      setRaidsCompleted(saved.raids_completed);

      const nextStates = buildIdleStates(tpl.nodes);
      nextStates[resumeNodeId] = shouldResume ? 'recovering' : 'paused';
      setNodeStates(nextStates);

      if (shouldResume) {
        setRecoveryBanner(
          `Auto-recovered run ${saved.run_id} at Raid #${plan.raidIndex} · skipped ${plan.skippedDoneCount} DONE checkpoint(s) without duplicate loot.`
        );
        setAnnouncement('Recovered interrupted workflow run from checkpoints.');
        setPhase('PAUSED');
        const resumeTimer = window.setTimeout(() => {
          setPhase('RUNNING');
        }, 900);
        return () => window.clearTimeout(resumeTimer);
      } else {
        setPhase(saved.phase);
      }
    }
  }, []);

  const executeSingleStep = useCallback(async () => {
    if (stepLockRef.current) return;
    stepLockRef.current = true;

    try {
      const currentNode = nodes.find((n) => n.id === activeNodeId) ?? nodes[0];
      const actionTag = currentNode.config.stepActionTag ?? 'VERIFY_ARMY';
      const idempotencyKey = buildIdempotencyKey(runId, raidIndex, currentNode.id, iteration);

      // Idempotency Check: Never re-execute or double-count a DONE checkpoint
      if (isCheckpointDone(idempotencyKey)) {
        const existingCps = readCheckpoints();
        const existingCp = existingCps.find((c) => c.idempotency_key === idempotencyKey)!;

        // Compute deterministic next step from graph edges
        const outEdge = activeTemplate.edges.find((e) => e.from === currentNode.id);
        const nextNodeId = outEdge ? outEdge.to : nodes[0].id;

        setNodeStates((prev) => ({
          ...prev,
          [currentNode.id]: 'done',
          [nextNodeId]: 'running',
        }));
        setActiveNodeId(nextNodeId);
        const skipLog: RaidLogEntry = {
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
          message: `Idempotency guard skipped already-DONE step (${idempotencyKey}). Zero duplicate loot.`,
          timestamp: Date.now(),
          idempotency_key: idempotencyKey,
          checkpoint_snapshot: existingCp,
        };
        setLogs((prev) => [skipLog, ...prev].slice(0, 120));
        return;
      }

      // Write PENDING checkpoint BEFORE executing step mutation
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
      upsertCheckpoint(pendingCheckpoint);

      setNodeStates((prev) => ({
        ...prev,
        [currentNode.id]: 'running',
      }));

      let nextNodeId = currentNode.id;
      let nextResources = { ...resources };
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
        nextResources = { ...nextResources, armyReadiness: 100 };
        const edge = activeTemplate.edges.find((e) => e.from === currentNode.id);
        nextNodeId = edge ? edge.to : nodes[1].id;
        logMessage = 'Verified 100% army camps & spells ready (0 Gems spent).';
      } else if (actionTag === 'SEARCH_MATCH') {
        const forceRich = iteration % 2 === 0;
        nextBase = generateEnemyBase(forceRich);
        const edge = activeTemplate.edges.find((e) => e.from === currentNode.id);
        nextNodeId = edge ? edge.to : nodes[2].id;
        logMessage = `Scouted ${nextBase.villageName} (TH${nextBase.thLevel} · ${
          nextBase.isDead ? 'Dead Base' : 'Active'
        } · ${Math.round((nextBase.gold + nextBase.elixir) / 1000)}k loot).`;
      } else if (actionTag === 'EVALUATE_BASE') {
        const baseToEval = nextBase ?? generateEnemyBase(true);
        nextBase = baseToEval;
        const ctx = buildSandboxContext(baseToEval, nextResources, guardrails);
        const evalRes = await evaluateConditionInSandbox(evaluatorCode, ctx, 180);

        if (!evalRes.ok) {
          // Safe timeout or syntax failure: halt step cleanly without freezing UI
          logStatus = 'SAFETY_BLOCKED';
          logMessage = evalRes.timedOut
            ? `Sandbox timeout (${evalRes.durationMs}ms): Infinite loop terminated safely.`
            : `Sandbox error: ${evalRes.error}`;
          nextPhase = 'PAUSED';
          setPhase('PAUSED');
          setNodeStates((prev) => ({ ...prev, [currentNode.id]: 'blocked' }));
          setAnnouncement(logMessage);

          const blockedCp: ExecutionCheckpoint = {
            ...pendingCheckpoint,
            status: 'DONE',
            timestamp: Date.now(),
            outcome_note: logMessage,
          };
          upsertCheckpoint(blockedCp);

          const entry: RaidLogEntry = {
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
          };
          setLogs((prev) => [entry, ...prev].slice(0, 120));
          persistSnapshot({
            phase: 'PAUSED',
            logs: [entry, ...logs].slice(0, 120),
            current_base: nextBase,
          });
          return;
        }

        if (evalRes.result) {
          const yesEdge = activeTemplate.edges.find(
            (e) => e.from === currentNode.id && e.branch === 'yes'
          );
          nextNodeId = yesEdge ? yesEdge.to : nodes[3].id;
          logMessage = `Predicate matched (${evalRes.durationMs}ms) -> Yes: Deploy Army.`;
        } else {
          const noEdge = activeTemplate.edges.find(
            (e) => e.from === currentNode.id && e.branch === 'no'
          );
          nextNodeId = noEdge ? noEdge.to : nodes[1].id;
          nextIteration += 1;
          logStatus = 'SKIPPED';
          logMessage = `Predicate returned false (${evalRes.durationMs}ms) -> No: Click Next.`;
        }
      } else if (actionTag === 'DEPLOY_ARMY') {
        const target = nextBase ?? generateEnemyBase(true);
        const lootEfficiency = target.isDead ? 0.88 : 0.62;
        goldDelta = Math.round(target.gold * lootEfficiency);
        elixirDelta = Math.round(target.elixir * lootEfficiency);

        if (templateId === 'trophy-push-safe') {
          stars = target.thExposed || target.isDead ? 2 : 1;
          trophyDelta = Math.round(target.trophyOffer * (stars === 2 ? 0.72 : 0.45));
          destructionPct = stars === 2 ? 68 : 54;
        } else {
          // Dead-base perimeter collector farming sometimes trades trophies when sniping collectors
          const win = target.isDead && Math.random() > 0.25;
          stars = win ? 1 : 0;
          trophyDelta = win ? Math.round(target.trophyOffer * 0.35) : -8;
          destructionPct = win ? 56 : 42;
        }

        nextResources = {
          ...nextResources,
          gold: nextResources.gold + goldDelta,
          elixir: nextResources.elixir + elixirDelta,
          trophies: Math.max(0, nextResources.trophies + trophyDelta),
          armyReadiness: 35,
        };
        nextRaidsCompleted += 1;

        const edge = activeTemplate.edges.find((e) => e.from === currentNode.id);
        nextNodeId = edge ? edge.to : nodes[4].id;
        logMessage = `Deployed ${
          currentNode.config.deploymentPattern ?? 'BARCH_PERIMETER'
        } -> ${destructionPct}% (${stars}★).`;
      } else if (actionTag === 'RETURN_DUMP_WALLS') {
        const threshold = currentNode.config.wallDumpThreshold ?? 4000000;
        let dumped = 0;
        if (nextResources.gold > threshold) {
          nextResources.gold -= 1000000;
          nextResources.wallsUpgraded += 1;
          dumped += 1;
        }
        if (nextResources.elixir > threshold) {
          nextResources.elixir -= 1000000;
          nextResources.wallsUpgraded += 1;
          dumped += 1;
        }
        nextResources.armyReadiness = 100;
        const edge = activeTemplate.edges.find((e) => e.from === currentNode.id);
        nextNodeId = edge ? edge.to : nodes[5].id;
        logMessage =
          dumped > 0
            ? `Returned home & upgraded ${dumped} wall segment(s) with overflow loot.`
            : 'Returned home, retrained army (100%), and banked raid loot.';
      } else if (actionTag === 'LOOP_CHECK') {
        const loopDecision = checkLoopGuardrails(nextRaidsCompleted, nextResources, guardrails);
        if (!loopDecision.canContinue) {
          nextPhase =
            loopDecision.haltReason === 'MIN_TROPHY_FLOOR' ? 'GUARDRAIL_HALTED' : 'COMPLETED';
          logStatus =
            loopDecision.haltReason === 'MIN_TROPHY_FLOOR' ? 'HALTED' : 'SUCCESS';
          logMessage = loopDecision.message;
          setPhase(nextPhase);
          setAnnouncement(logMessage);
        } else {
          nextRaidIndex += 1;
          nextIteration += 1;
          const edge = activeTemplate.edges.find((e) => e.from === currentNode.id);
          nextNodeId = edge ? edge.to : nodes[0].id;
          logMessage = loopDecision.message;
        }
      }

      // Mark checkpoint DONE
      const doneCheckpoint: ExecutionCheckpoint = {
        ...pendingCheckpoint,
        status: 'DONE',
        timestamp: Date.now(),
        resources: nextResources,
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
      upsertCheckpoint(doneCheckpoint);

      const newLog: RaidLogEntry = {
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
      };

      const nextLogs = [newLog, ...logs].slice(0, 120);

      setResources(nextResources);
      setCurrentBase(nextBase);
      setRaidIndex(nextRaidIndex);
      setIteration(nextIteration);
      setRaidsCompleted(nextRaidsCompleted);
      setLogs(nextLogs);
      setActiveNodeId(nextNodeId);
      setRecoveryBanner(null);

      setNodeStates(() => {
        const updated = buildIdleStates(nodes);
        updated[currentNode.id] = logStatus === 'HALTED' ? 'blocked' : 'done';
        if (nextPhase === 'RUNNING') {
          updated[nextNodeId] = 'running';
        }
        return updated;
      });

      setAnnouncement(logMessage);

      persistSnapshot({
        phase: nextPhase,
        current_step_id: nextNodeId,
        raid_index: nextRaidIndex,
        iteration: nextIteration,
        raids_completed: nextRaidsCompleted,
        resources: nextResources,
        current_base: nextBase,
        logs: nextLogs,
      });
    } finally {
      stepLockRef.current = false;
    }
  }, [
    activeNodeId,
    activeTemplate.edges,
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
    templateId,
  ]);

  // Continuous execution loop (950ms pacing per node)
  useEffect(() => {
    if (phase !== 'RUNNING') return;
    const timer = window.setTimeout(() => {
      void executeSingleStep();
    }, 950);
    return () => window.clearTimeout(timer);
  }, [phase, activeNodeId, iteration, raidIndex, executeSingleStep]);

  // Connection Lost auto-detection & reconnect handshake countdown
  useEffect(() => {
    if (phase !== 'CONNECTION_LOST') {
      setReconnectCountdown(null);
      return;
    }
    setReconnectCountdown(3);
    const interval = window.setInterval(() => {
      setReconnectCountdown((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          window.clearInterval(interval);
          handleDismissConnectionLost();
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const handleStartOrResume = () => {
    if (phase === 'COMPLETED' || phase === 'GUARDRAIL_HALTED') {
      // Start fresh cycle keeping resources & guardrails
      const freshRun = createRunId();
      setRunId(freshRun);
      setRaidIndex(1);
      setIteration(1);
      setRaidsCompleted(0);
      setActiveNodeId(nodes[0].id);
      setNodeStates({ ...buildIdleStates(nodes), [nodes[0].id]: 'running' });
      setRecoveryBanner(null);
      setPhase('RUNNING');
      setAnnouncement('Started new raid automation cycle.');
      return;
    }

    setRecoveryBanner(null);
    setNodeStates((prev) => ({ ...prev, [activeNodeId]: 'running' }));
    setPhase('RUNNING');
    setAnnouncement('Workflow execution running.');
  };

  const handlePause = () => {
    setPhase('PAUSED');
    setNodeStates((prev) => ({ ...prev, [activeNodeId]: 'paused' }));
    persistSnapshot({ phase: 'PAUSED' });
    setAnnouncement('Workflow paused.');
  };

  const handleStepOnce = () => {
    void executeSingleStep();
  };

  const handleResetAll = () => {
    clearCheckpoints();
    clearEngineState();
    const tpl =
      STARTER_TEMPLATES.find((t) => t.id === templateId) ?? STARTER_TEMPLATES[0];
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
    setNodeStates(buildIdleStates(freshNodes));
    setRecoveryBanner(null);
    setAnnouncement('Workflow and checkpoint store reset.');
  };

  const handleSimulateCrash = () => {
    const wasRunning = phase === 'RUNNING' || phase === 'IDLE' || phase === 'PAUSED';
    wasRunningBeforeChaosRef.current = phase === 'RUNNING';

    // 1. Immediately halt execution and wipe volatile in-memory state
    setPhase('CRASH_RECOVERING');
    setCurrentBase(null);
    setNodeStates(buildIdleStates(nodes));
    setRecoveryBanner(
      'Simulated hard crash! In-memory state wiped — recovering exact step from localStorage execution_checkpoints...'
    );
    setAnnouncement('Simulated hard crash triggered. Recovering from checkpoints.');

    // 2. Recover cleanly from persisted execution_checkpoints without duplicating loot
    window.setTimeout(() => {
      const saved = loadEngineState();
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

      const recoveredStates = buildIdleStates(nodes);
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

      setLogs((prev) => [recoveryLog, ...(saved?.logs ?? prev)].slice(0, 120));
      setRecoveryBanner(
        `Recovered run ${targetRunId} at Raid #${plan.raidIndex} · Skipped ${plan.skippedDoneCount} DONE step(s) with 0 duplicate loot.`
      );
      setPhase(wasRunning && wasRunningBeforeChaosRef.current ? 'RUNNING' : 'PAUSED');
      setAnnouncement('Checkpoint recovery complete.');
    }, 850);
  };

  const handleInjectConnectionLost = () => {
    wasRunningBeforeChaosRef.current = phase === 'RUNNING';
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
    setLogs((prev) => [interruptLog, ...prev].slice(0, 120));
    setAnnouncement('Connection Lost popup injected. Workflow paused safely.');
  };

  const handleDismissConnectionLost = () => {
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
    setLogs((prev) => [restoredLog, ...prev].slice(0, 120));
    setAnnouncement('Connection restored. Workflow resumed.');
  };

  const handleSelectTemplate = (nextTplId: string) => {
    const tpl = STARTER_TEMPLATES.find((t) => t.id === nextTplId);
    if (!tpl) return;
    clearCheckpoints();
    clearEngineState();
    const freshNodes = cloneNodes(tpl.nodes);
    const condNode = freshNodes.find((n) => n.kind === 'condition');
    setTemplateId(tpl.id);
    setNodes(freshNodes);
    setSelectedNodeId(condNode?.id ?? freshNodes[0].id);
    setActiveNodeId(freshNodes[0].id);
    setNodeStates(buildIdleStates(freshNodes));
    setEvaluatorCode(condNode?.config.code ?? DEFAULT_DEAD_BASE_EVALUATOR);
    setRunId(createRunId());
    setPhase('IDLE');
    setRaidIndex(1);
    setIteration(1);
    setRaidsCompleted(0);
    setCurrentBase(null);
    setRecoveryBanner(null);
    setLogs([]);
    setAnnouncement(`Loaded starter template: ${tpl.name}`);
  };

  const handleMoveNode = (nodeId: string, x: number, y: number) => {
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, x, y } : n)));
  };

  const handleResetLayout = () => {
    setNodes((prev) =>
      prev.map((n) => {
        const orig = activeTemplate.nodes.find((o) => o.id === n.id);
        return orig ? { ...n, x: orig.x, y: orig.y } : n;
      })
    );
  };

  const handleUpdateNodeConfig = (nodeId: string, patch: Partial<WorkflowNode['config']>) => {
    setNodes((prev) =>
      prev.map((n) => (n.id === nodeId ? { ...n, config: { ...n.config, ...patch } } : n))
    );
  };

  const handleTestGemBoostAttempt = () => {
    const decision = checkGemSpendGuardrail(25, 'Instant Train Army Boost', guardrails);
    const idempotencyKey = buildIdempotencyKey(runId, raidIndex, selectedNodeId, iteration);
    const snapshot: ExecutionCheckpoint = {
      run_id: runId,
      step_id: selectedNodeId,
      node_label: 'Gem Boost Interceptor Check',
      status: 'DONE',
      raid_index: raidIndex,
      iteration,
      idempotency_key: idempotencyKey,
      timestamp: Date.now(),
      resources: decision.allowed
        ? { ...resources, gems: Math.max(0, resources.gems - decision.gemsSpent) }
        : { ...resources },
      base: null,
      outcome_note: decision.reason,
    };

    if (decision.allowed) {
      setResources((prev) => ({
        ...prev,
        gems: Math.max(0, prev.gems - decision.gemsSpent),
        armyReadiness: 100,
      }));
    } else {
      setNodeStates((prev) => ({ ...prev, [selectedNodeId]: 'blocked' }));
    }

    const entry: RaidLogEntry = {
      id: `log-gem-${Date.now()}`,
      raid_index: raidIndex,
      step_id: selectedNodeId,
      node_title: 'Zero-Gem-Spend Circuit Breaker',
      gold_gained: 0,
      elixir_gained: 0,
      trophy_delta: 0,
      destruction_pct: 0,
      stars: 0,
      status: decision.allowed ? 'SUCCESS' : 'SAFETY_BLOCKED',
      message: decision.reason,
      timestamp: Date.now(),
      idempotency_key: idempotencyKey,
      checkpoint_snapshot: snapshot,
    };
    setLogs((prev) => [entry, ...prev].slice(0, 120));
    setAnnouncement(decision.reason);
  };

  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  const activeNode = nodes.find((n) => n.id === activeNodeId);
  const deployNode = nodes.find((n) => n.config.stepActionTag === 'DEPLOY_ARMY');

  return (
    <div className="min-h-screen flex flex-col bg-zinc-950 text-zinc-100">
      {/* Screen Reader Live Region */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <HeaderBar
        phase={phase}
        raidIndex={raidIndex}
        maxRaids={guardrails.maxRaidLimit}
        onStartOrResume={handleStartOrResume}
        onPause={handlePause}
        onStepOnce={handleStepOnce}
        onResetAll={handleResetAll}
        onSimulateCrash={handleSimulateCrash}
        onInjectConnectionLost={handleInjectConnectionLost}
        onOpenVerificationSuite={() => setVerificationOpen(true)}
      />

      {/* Split-Screen Architecture */}
      <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-zinc-800">
        {/* Left Panel: Visual Workflow Builder + Inspector & Safety Guardrails */}
        <main className="xl:col-span-7 flex flex-col min-w-0">
          <WorkflowCanvas
            templates={STARTER_TEMPLATES}
            activeTemplateId={templateId}
            nodes={nodes}
            edges={activeTemplate.edges}
            activeNodeId={activeNodeId}
            selectedNodeId={selectedNodeId}
            nodeStates={nodeStates}
            phase={phase}
            recoveryBanner={recoveryBanner}
            onSelectTemplate={handleSelectTemplate}
            onSelectNode={setSelectedNodeId}
            onMoveNode={handleMoveNode}
            onResetLayout={handleResetLayout}
          />

          <NodeInspectorPanel
            selectedNode={selectedNode}
            evaluatorCode={evaluatorCode}
            onChangeEvaluatorCode={setEvaluatorCode}
            onUpdateNodeConfig={handleUpdateNodeConfig}
            onTestGemBoostAttempt={handleTestGemBoostAttempt}
            guardrails={guardrails}
            onChangeGuardrails={setGuardrails}
            currentBase={currentBase}
            resources={resources}
          />
        </main>

        {/* Right Panel: Live Battle Testbed & Execution Debugger */}
        <aside
          aria-label="Live Battle Testbed and Execution Debugger"
          className="xl:col-span-5 flex flex-col min-w-0"
        >
          <BattleCanvas
            resources={resources}
            currentBase={currentBase}
            activeActionTag={activeNode?.config.stepActionTag ?? ''}
            phase={phase}
            zeroGemLock={guardrails.zeroGemSpendLock}
            deploymentPattern={deployNode?.config.deploymentPattern ?? 'BARCH_PERIMETER'}
            onDismissConnectionLost={handleDismissConnectionLost}
            reconnectCountdownSec={reconnectCountdown}
          />

          <ExecutionLogPanel logs={logs} onSelectLogEntry={setReplayEntry} />
        </aside>
      </div>

      {/* Step Replay JSON Snapshot Drawer */}
      <StepReplayDrawer entry={replayEntry} onClose={() => setReplayEntry(null)} />

      {/* Built-In Verification Suite Modal */}
      <VerificationModal
        open={verificationOpen}
        onClose={() => setVerificationOpen(false)}
      />
    </div>
  );
}
