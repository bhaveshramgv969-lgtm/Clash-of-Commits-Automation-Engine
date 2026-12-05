import { useState } from 'react';
import { BattleCanvas } from './components/BattleCanvas';
import { ExecutionLogPanel } from './components/ExecutionLogPanel';
import { HeaderBar } from './components/HeaderBar';
import { NodeInspectorPanel } from './components/NodeInspectorPanel';
import { StepReplayDrawer } from './components/StepReplayDrawer';
import { VerificationModal } from './components/VerificationModal';
import { WorkflowCanvas } from './components/WorkflowCanvas';
import { STARTER_TEMPLATES } from './data/templates';
import { useWorkflowEngine } from './engine/useWorkflowEngine';
import { RaidLogEntry } from './types/workflow';

/**
 * Root ClashFlow application shell orchestrating the split-screen workflow builder,
 * live battle testbed, execution debugger, and verification modal.
 */
export default function App() {
  const engine = useWorkflowEngine();
  const [replayEntry, setReplayEntry] = useState<RaidLogEntry | null>(null);
  const [verificationOpen, setVerificationOpen] = useState<boolean>(false);

  const selectedNode = engine.nodes.find((n) => n.id === engine.selectedNodeId);
  const activeNode = engine.nodes.find((n) => n.id === engine.activeNodeId);
  const deployNode = engine.nodes.find((n) => n.config.stepActionTag === 'DEPLOY_ARMY');

  return (
    <div className="min-h-screen flex flex-col bg-zinc-950 text-zinc-100">
      <a
        href="#main-workflow-panel"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-emerald-500 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-zinc-950"
      >
        Skip to Workflow Builder
      </a>

      {/* Screen Reader Live Region */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {engine.announcement}
      </div>

      <HeaderBar
        phase={engine.phase}
        raidIndex={engine.raidIndex}
        maxRaids={engine.guardrails.maxRaidLimit}
        onStartOrResume={engine.startOrResume}
        onPause={engine.pause}
        onStepOnce={engine.stepOnce}
        onResetAll={engine.resetAll}
        onSimulateCrash={engine.simulateCrash}
        onInjectConnectionLost={engine.injectConnectionLost}
        onOpenVerificationSuite={() => setVerificationOpen(true)}
      />

      <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-zinc-800">
        <main id="main-workflow-panel" className="xl:col-span-7 flex flex-col min-w-0">
          <WorkflowCanvas
            templates={STARTER_TEMPLATES}
            activeTemplateId={engine.templateId}
            nodes={engine.nodes}
            edges={engine.activeTemplate.edges}
            activeNodeId={engine.activeNodeId}
            selectedNodeId={engine.selectedNodeId}
            nodeStates={engine.nodeStates}
            phase={engine.phase}
            recoveryBanner={engine.recoveryBanner}
            onSelectTemplate={engine.selectTemplate}
            onSelectNode={engine.setSelectedNodeId}
            onMoveNode={engine.moveNode}
            onResetLayout={engine.resetLayout}
          />

          <NodeInspectorPanel
            selectedNode={selectedNode}
            evaluatorCode={engine.evaluatorCode}
            onChangeEvaluatorCode={engine.setEvaluatorCode}
            onUpdateNodeConfig={engine.updateNodeConfig}
            onTestGemBoostAttempt={engine.testGemBoostAttempt}
            guardrails={engine.guardrails}
            onChangeGuardrails={engine.updateGuardrails}
            currentBase={engine.currentBase}
            resources={engine.resources}
          />
        </main>

        <aside
          aria-label="Live Battle Testbed and Execution Debugger"
          className="xl:col-span-5 flex flex-col min-w-0"
        >
          <BattleCanvas
            resources={engine.resources}
            currentBase={engine.currentBase}
            activeActionTag={activeNode?.config.stepActionTag ?? ''}
            phase={engine.phase}
            zeroGemLock={engine.guardrails.zeroGemSpendLock}
            deploymentPattern={deployNode?.config.deploymentPattern ?? 'BARCH_PERIMETER'}
            onDismissConnectionLost={engine.dismissConnectionLost}
            reconnectCountdownSec={engine.reconnectCountdown}
          />

          <ExecutionLogPanel logs={engine.logs} onSelectLogEntry={setReplayEntry} />
        </aside>
      </div>

      <StepReplayDrawer entry={replayEntry} onClose={() => setReplayEntry(null)} />

      <VerificationModal
        open={verificationOpen}
        onClose={() => setVerificationOpen(false)}
      />
    </div>
  );
}
