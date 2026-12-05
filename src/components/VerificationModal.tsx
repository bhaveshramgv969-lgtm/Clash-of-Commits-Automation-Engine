import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, FlaskConical, Play, X, XCircle } from 'lucide-react';
import { runVerificationSuite } from '../tests/verificationSuite';
import { VerificationTestResult } from '../types/workflow';

interface VerificationModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Built-in Verification Suite dialog executing live assertions against checkpoint
 * persistence, idempotency, Web Worker timeout protection, and security validators.
 */
export function VerificationModal({ open, onClose }: VerificationModalProps) {
  const [results, setResults] = useState<VerificationTestResult[]>([]);
  const [running, setRunning] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const executeTests = async () => {
    setRunning(true);
    const out = await runVerificationSuite();
    setResults(out);
    setRunning(false);
  };

  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();
    let cancelled = false;

    void runVerificationSuite().then((out) => {
      if (!cancelled) {
        setResults(out);
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    globalThis.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelled = true;
      globalThis.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const passedCount = results.filter((r) => r.passed).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="verification-suite-title"
      aria-describedby="verification-suite-desc"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <FlaskConical className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            <div>
              <h2 id="verification-suite-title" className="text-base font-bold text-zinc-100">
                Recovery &amp; Guardrail Verification Suite
              </h2>
              <p id="verification-suite-desc" className="text-xs text-zinc-400">
                Live automated assertions against checkpoint persistence, idempotency, Web Worker timeout, security validation, and circuit breakers.
              </p>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close Verification Suite"
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div
          aria-live="polite"
          className="p-6 flex flex-col gap-3 max-h-[65vh] overflow-y-auto"
        >
          {running && results.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-400">
              Running isolated assertions (Web Worker timeout &amp; localStorage checkpoint recovery)...
            </div>
          ) : (
            results.map((item) => (
              <div
                key={item.id}
                className={`rounded-xl border p-4 ${
                  item.passed
                    ? 'border-emerald-500/30 bg-emerald-500/5'
                    : 'border-rose-500/40 bg-rose-500/10'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-zinc-400">
                      {item.category} · <span className="font-mono tabular-nums">{item.durationMs}ms</span>
                    </div>
                    <h3 className="mt-0.5 text-sm font-semibold text-zinc-100">
                      {item.name}
                    </h3>
                    <p className="mt-1 text-xs text-zinc-300 leading-relaxed">
                      {item.detail}
                    </p>
                  </div>

                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-xs font-bold ${
                      item.passed
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {item.passed ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>PASS</span>
                      </>
                    ) : (
                      <>
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>FAIL</span>
                      </>
                    )}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-zinc-800 bg-zinc-900/50 px-6 py-3.5">
          <div className="text-xs font-medium text-zinc-300 tabular-nums">
            {running
              ? 'Executing assertions...'
              : `${passedCount}/${results.length} rubric assertions passing`}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void executeTests()}
              disabled={running}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>{running ? 'Running...' : 'Re-run All Tests'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
