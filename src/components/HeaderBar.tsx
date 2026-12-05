import {
  AlertTriangle,
  FlaskConical,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  StepForward,
  WifiOff,
  Zap,
} from 'lucide-react';
import { EnginePhase } from '../types/workflow';

interface HeaderBarProps {
  phase: EnginePhase;
  raidIndex: number;
  maxRaids: number;
  onStartOrResume: () => void;
  onPause: () => void;
  onStepOnce: () => void;
  onResetAll: () => void;
  onSimulateCrash: () => void;
  onInjectConnectionLost: () => void;
  onOpenVerificationSuite: () => void;
}

export function HeaderBar({
  phase,
  raidIndex,
  maxRaids,
  onStartOrResume,
  onPause,
  onStepOnce,
  onResetAll,
  onSimulateCrash,
  onInjectConnectionLost,
  onOpenVerificationSuite,
}: HeaderBarProps) {
  const isRunning = phase === 'RUNNING';
  const isBlockedChaos = phase === 'CRASH_RECOVERING' || phase === 'CONNECTION_LOST';

  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 bg-zinc-950 px-5 py-3">
      {/* Brand Wordmark */}
      <div className="flex items-center gap-3 min-w-0">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
          aria-hidden="true"
        >
          <Zap className="h-4 w-4" />
        </div>
        <div className="flex items-baseline gap-2.5 truncate">
          <h1 className="text-base font-bold tracking-tight text-zinc-100 whitespace-nowrap">
            ClashFlow
          </h1>
          <span className="hidden sm:inline text-xs text-zinc-400 whitespace-nowrap">
            Unbreakable Raid Automation Engine
          </span>
        </div>
      </div>

      {/* Primary Execution & Chaos Controls */}
      <div
        className="flex flex-wrap items-center gap-2"
        role="toolbar"
        aria-label="Workflow execution and chaos testing controls"
      >
        {isRunning ? (
          <button
            type="button"
            onClick={onPause}
            aria-label="Pause workflow execution"
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Pause</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStartOrResume}
            disabled={isBlockedChaos}
            aria-label={phase === 'PAUSED' ? 'Resume workflow execution' : 'Start workflow execution'}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>
              {phase === 'PAUSED'
                ? 'Resume'
                : phase === 'COMPLETED' || phase === 'GUARDRAIL_HALTED'
                ? 'Run New Cycle'
                : 'Run Workflow'}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={onStepOnce}
          disabled={isRunning || isBlockedChaos}
          aria-label="Execute single workflow step"
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <StepForward className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Step</span>
        </button>

        <button
          type="button"
          onClick={onResetAll}
          aria-label="Reset workflow run and clear checkpoints"
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reset</span>
        </button>

        <div className="mx-1 hidden h-5 w-px bg-zinc-800 lg:block" aria-hidden="true" />

        {/* Chaos Testing Controls */}
        <button
          type="button"
          onClick={onSimulateCrash}
          disabled={phase === 'CRASH_RECOVERING'}
          aria-label="Simulate hard crash and trigger checkpoint recovery"
          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Simulate Hard Crash</span>
        </button>

        <button
          type="button"
          onClick={onInjectConnectionLost}
          disabled={phase === 'CONNECTION_LOST' || phase === 'CRASH_RECOVERING'}
          aria-label="Inject Connection Lost popup over battle canvas"
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Inject &ldquo;Connection Lost&rdquo;</span>
        </button>

        <div className="mx-1 hidden h-5 w-px bg-zinc-800 lg:block" aria-hidden="true" />

        {/* Built-in Verification Suite */}
        <button
          type="button"
          onClick={onOpenVerificationSuite}
          aria-label="Open Recovery and Guardrail Verification Tests"
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-100 transition-colors hover:border-emerald-500/50 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FlaskConical className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          <span>Run Verification Tests</span>
        </button>

        {/* Compact Cycle Counter */}
        <div
          className="hidden xl:flex items-center gap-1.5 pl-2 text-xs text-zinc-400 tabular-nums whitespace-nowrap"
          aria-label={`Current raid ${raidIndex} of ${maxRaids}`}
        >
          <ShieldAlert className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
          <span>
            Raid {Math.min(raidIndex, maxRaids)}/{maxRaids}
          </span>
        </div>
      </div>
    </header>
  );
}
