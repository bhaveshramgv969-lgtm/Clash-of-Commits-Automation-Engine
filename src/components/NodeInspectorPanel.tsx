import { useState } from 'react';
import {
  AlertOctagon,
  Code2,
  Play,
  ShieldCheck,
  ShieldOff,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { LIMITS, TIMING } from '../config/constants';
import {
  buildSandboxContext,
  evaluateConditionInSandbox,
  SandboxEvalResult,
} from '../security/sandboxEvaluator';
import {
  EnemyBase,
  ResourceSnapshot,
  SafetyGuardrails,
  WorkflowNode,
} from '../types/workflow';

interface NodeInspectorPanelProps {
  selectedNode: WorkflowNode | undefined;
  evaluatorCode: string;
  onChangeEvaluatorCode: (nextCode: string) => void;
  onUpdateNodeConfig: (nodeId: string, patch: Partial<WorkflowNode['config']>) => void;
  onTestGemBoostAttempt: () => void;
  guardrails: SafetyGuardrails;
  onChangeGuardrails: (next: Partial<SafetyGuardrails>) => void;
  currentBase: EnemyBase | null;
  resources: ResourceSnapshot;
}

/**
 * Displays the selected node configuration, timeout-protected JavaScript predicate
 * sandbox editor, and Hard Safety Guardrails panel.
 */
export function NodeInspectorPanel({
  selectedNode,
  evaluatorCode,
  onChangeEvaluatorCode,
  onUpdateNodeConfig,
  onTestGemBoostAttempt,
  guardrails,
  onChangeGuardrails,
  currentBase,
  resources,
}: NodeInspectorPanelProps) {
  const [sandboxTestResult, setSandboxTestResult] = useState<SandboxEvalResult | null>(null);
  const [testingSandbox, setTestingSandbox] = useState(false);

  const handleRunSandboxTest = async (overrideCode?: string) => {
    const codeToRun = overrideCode ?? evaluatorCode;
    const targetBase: EnemyBase = currentBase ?? {
      id: 'sample-preview',
      villageName: 'Preview Ruins',
      thLevel: 11,
      gold: 510000,
      elixir: 495000,
      trophyOffer: 22,
      isDead: true,
      thExposed: false,
      defensePower: 40,
      buildings: [],
    };
    setTestingSandbox(true);
    const ctx = buildSandboxContext(targetBase, resources, guardrails);
    const res = await evaluateConditionInSandbox(codeToRun, ctx, TIMING.SANDBOX_TIMEOUT_MS);
    setSandboxTestResult(res);
    setTestingSandbox(false);
  };

  return (
    <section
      aria-label="Node Inspector and Hard Safety Guardrails"
      className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-800 bg-zinc-950"
    >
      {/* Left: Selected Node Inspector & Sandboxed Evaluator */}
      <div className="lg:col-span-7 p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sliders className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-zinc-100 truncate">
              {selectedNode ? `Inspector: ${selectedNode.title}` : 'Select a Workflow Node'}
            </h2>
          </div>
          {selectedNode && (
            <span className="text-xs font-mono text-zinc-500 whitespace-nowrap">
              {selectedNode.id}
            </span>
          )}
        </div>

        {selectedNode?.kind === 'condition' ? (
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="sandbox-code-editor"
                className="flex items-center gap-1.5 text-xs font-medium text-zinc-300"
              >
                <Code2 className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                <span>
                  Sandboxed Loot Evaluator (Blob Worker · {TIMING.SANDBOX_TIMEOUT_MS}ms timeout)
                </span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const loopCode = 'while(true) {} // Infinite loop safety test';
                    onChangeEvaluatorCode(loopCode);
                    void handleRunSandboxTest(loopCode);
                  }}
                  className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 cursor-pointer whitespace-nowrap"
                >
                  Test Infinite Loop
                </button>
                <button
                  type="button"
                  onClick={() => void handleRunSandboxTest()}
                  disabled={testingSandbox}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 border border-emerald-500/40 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer whitespace-nowrap"
                >
                  <Play className="h-3 w-3" aria-hidden="true" />
                  <span>{testingSandbox ? 'Running...' : 'Test on Base'}</span>
                </button>
              </div>
            </div>

            <p id="sandbox-code-hint" className="sr-only">
              Enter a JavaScript boolean expression using base, army, resources, and guardrails. Maximum {LIMITS.MAX_PREDICATE_LENGTH} characters. Network and global evaluation APIs are blocked.
            </p>
            <textarea
              id="sandbox-code-editor"
              value={evaluatorCode}
              maxLength={LIMITS.MAX_PREDICATE_LENGTH}
              onChange={(e) => onChangeEvaluatorCode(e.target.value)}
              rows={4}
              spellCheck={false}
              aria-label="Custom JavaScript condition snippet"
              aria-describedby="sandbox-code-hint"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
            />

            {sandboxTestResult && (
              <div
                role="status"
                aria-live="polite"
                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                  sandboxTestResult.ok
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                }`}
              >
                <span className="truncate">
                  {sandboxTestResult.ok
                    ? `Evaluated cleanly -> ${sandboxTestResult.result ? 'TRUE (Deploy Army)' : 'FALSE (Click Next)'}`
                    : sandboxTestResult.timedOut
                    ? `TIMEOUT PROTECTED: ${sandboxTestResult.error}`
                    : `SANDBOX BLOCKED: ${sandboxTestResult.error}`}
                </span>
                <span className="font-mono tabular-nums shrink-0 text-[11px]">
                  {sandboxTestResult.durationMs}ms
                </span>
              </div>
            )}
          </div>
        ) : selectedNode ? (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-zinc-400 leading-relaxed">{selectedNode.subtitle}</p>

            {selectedNode.config.stepActionTag === 'DEPLOY_ARMY' && (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="deployment-pattern-select"
                  className="text-xs font-medium text-zinc-300"
                >
                  Saved Deployment Pattern
                </label>
                <select
                  id="deployment-pattern-select"
                  value={selectedNode.config.deploymentPattern ?? 'BARCH_PERIMETER'}
                  onChange={(e) =>
                    onUpdateNodeConfig(selectedNode.id, {
                      deploymentPattern: e.target.value as
                        | 'BARCH_PERIMETER'
                        | 'GIANT_WIZARD_CORE'
                        | 'SNEAKY_GOBLIN_SNIPE',
                    })
                  }
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                >
                  <option value="BARCH_PERIMETER">4-Side Barch + Giants Perimeter Sweep</option>
                  <option value="GIANT_WIZARD_CORE">Giant-Wizard Funnel + Rage Core Push</option>
                  <option value="SNEAKY_GOBLIN_SNIPE">Precision Collector &amp; TH Snipe</option>
                </select>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-200">
                  Circuit Breaker Test: Gem-Spend Action
                </div>
                <div className="text-[11px] text-zinc-400">
                  Simulates an automated &ldquo;Instant Train / Boost&rdquo; call costing{' '}
                  {LIMITS.DEFAULT_GEM_BOOST_COST} Gems.
                </div>
              </div>
              <button
                type="button"
                onClick={onTestGemBoostAttempt}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Attempt {LIMITS.DEFAULT_GEM_BOOST_COST}-Gem Spend</span>
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-zinc-500">
            Click or tab to any node on the workflow graph to inspect parameters or edit sandboxed logic.
          </p>
        )}
      </div>

      {/* Right: Hard Safety Guardrails Panel */}
      <div className="lg:col-span-5 p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {guardrails.zeroGemSpendLock ? (
              <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            ) : (
              <ShieldOff className="h-4 w-4 text-rose-400" aria-hidden="true" />
            )}
            <h2 className="text-sm font-semibold text-zinc-100">Hard Safety Guardrails</h2>
          </div>
          <span
            className={`text-xs font-medium ${
              guardrails.zeroGemSpendLock ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {guardrails.zeroGemSpendLock ? 'Protected' : 'Gem Lock Off'}
          </span>
        </div>

        {/* Zero-Gem-Spend Lock */}
        <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2.5">
          <div className="min-w-0">
            <div id="gem-lock-label" className="text-xs font-semibold text-zinc-100">
              Zero-Gem-Spend Lock
            </div>
            <div id="gem-lock-desc" className="text-[11px] text-zinc-400">
              Blocks all actions attempting to consume Gems
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={guardrails.zeroGemSpendLock}
            aria-labelledby="gem-lock-label"
            aria-describedby="gem-lock-desc"
            onClick={() =>
              onChangeGuardrails({
                zeroGemSpendLock: !guardrails.zeroGemSpendLock,
              })
            }
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
              guardrails.zeroGemSpendLock
                ? 'border-emerald-400/50 bg-emerald-500'
                : 'border-zinc-700 bg-zinc-800'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-zinc-950 transition-transform ${
                guardrails.zeroGemSpendLock ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Max Raid Limit & Minimum Trophy Floor */}
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label
              htmlFor="guardrail-max-raids"
              className="text-[11px] font-medium text-zinc-400"
            >
              Max Raid Limit
            </label>
            <input
              id="guardrail-max-raids"
              type="number"
              min={LIMITS.MIN_RAID_LIMIT}
              max={LIMITS.MAX_RAID_LIMIT}
              value={guardrails.maxRaidLimit}
              aria-describedby="guardrail-bounds-desc"
              onChange={(e) =>
                onChangeGuardrails({
                  maxRaidLimit: Number(e.target.value),
                })
              }
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 font-mono text-xs text-zinc-100 tabular-nums focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor="guardrail-trophy-floor"
              className="text-[11px] font-medium text-zinc-400"
            >
              Minimum Trophy Floor
            </label>
            <input
              id="guardrail-trophy-floor"
              type="number"
              min={LIMITS.MIN_TROPHY_FLOOR}
              max={LIMITS.MAX_TROPHY_FLOOR}
              step={LIMITS.TROPHY_FLOOR_STEP}
              value={guardrails.minTrophyFloor}
              aria-describedby="guardrail-bounds-desc"
              onChange={(e) =>
                onChangeGuardrails({
                  minTrophyFloor: Number(e.target.value),
                })
              }
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 font-mono text-xs text-zinc-100 tabular-nums focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
            />
          </div>
        </div>

        <div
          id="guardrail-bounds-desc"
          className="flex items-center gap-1.5 text-[11px] text-zinc-500"
        >
          <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden="true" />
          <span>Workflow halts automatically if trophies fall below floor or limit is met.</span>
        </div>
      </div>
    </section>
  );
}
