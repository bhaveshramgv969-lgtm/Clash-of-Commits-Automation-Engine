import { useEffect, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { TIMING } from '../config/constants';
import { RaidLogEntry } from '../types/workflow';

interface StepReplayDrawerProps {
  entry: RaidLogEntry | null;
  onClose: () => void;
}

/**
 * Accessible slide-over drawer displaying the exact JSON checkpoint snapshot
 * for a selected raid execution log entry. Supports Escape dismissal.
 */
export function StepReplayDrawer({ entry, onClose }: StepReplayDrawerProps) {
  const [copied, setCopied] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!entry) return;
    closeBtnRef.current?.focus();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    globalThis.addEventListener('keydown', handleKeyDown);
    return () => globalThis.removeEventListener('keydown', handleKeyDown);
  }, [entry, onClose]);

  if (!entry) return null;

  const jsonString = JSON.stringify(
    {
      log_id: entry.id,
      raid_index: entry.raid_index,
      status: entry.status,
      message: entry.message,
      metrics: {
        gold_gained: entry.gold_gained,
        elixir_gained: entry.elixir_gained,
        trophy_delta: entry.trophy_delta,
        destruction_pct: entry.destruction_pct,
        stars: entry.stars,
      },
      checkpoint_snapshot: entry.checkpoint_snapshot,
    },
    null,
    2
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jsonString);
      setCopied(true);
      globalThis.setTimeout(() => setCopied(false), TIMING.COPY_FEEDBACK_MS);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-zinc-950/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="step-replay-title"
      aria-describedby="step-replay-idempotency"
    >
      <div className="flex h-full w-full max-w-lg flex-col border-l border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-5 py-4">
          <div className="min-w-0">
            <h2 id="step-replay-title" className="text-sm font-bold text-zinc-100 truncate">
              Step Replay Snapshot · Raid #{entry.raid_index}
            </h2>
            <p
              id="step-replay-idempotency"
              className="mt-0.5 font-mono text-[11px] text-zinc-400 truncate"
            >
              {entry.idempotency_key}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close Step Replay Drawer"
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center justify-between border-b border-zinc-800/80 bg-zinc-900/40 px-5 py-2.5 text-xs">
          <span className="text-zinc-400">
            Checkpoint Status:{' '}
            <strong className="font-mono text-emerald-400">
              {entry.checkpoint_snapshot.status}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label="Copy checkpoint JSON snapshot to clipboard"
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>Copy JSON</span>
              </>
            )}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <pre
            tabIndex={0}
            aria-label="Step checkpoint JSON payload"
            className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4 font-mono text-xs leading-relaxed text-zinc-200 overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            {jsonString}
          </pre>
        </div>
      </div>
    </div>
  );
}
