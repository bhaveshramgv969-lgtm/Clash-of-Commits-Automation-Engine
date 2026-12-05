import { EnemyBase, ResourceSnapshot, SafetyGuardrails } from '../types/workflow';

export interface SandboxContext {
  base: {
    id: string;
    villageName: string;
    thLevel: number;
    gold: number;
    elixir: number;
    trophyOffer: number;
    isDead: boolean;
    thExposed: boolean;
    defensePower: number;
  };
  army: {
    readiness: number;
  };
  resources: ResourceSnapshot;
  guardrails: SafetyGuardrails;
}

export interface SandboxEvalResult {
  ok: boolean;
  result: boolean;
  timedOut: boolean;
  durationMs: number;
  error?: string;
}

const WORKER_SCRIPT = `
self.onmessage = function(e) {
  const { code, context } = e.data;
  try {
    const fn = new Function(
      'base',
      'army',
      'resources',
      'guardrails',
      'fetch',
      'XMLHttpRequest',
      'WebSocket',
      'importScripts',
      '"use strict";\\n' + code
    );
    const raw = fn(
      context.base,
      context.army,
      context.resources,
      context.guardrails,
      undefined,
      undefined,
      undefined,
      undefined
    );
    self.postMessage({ ok: true, result: Boolean(raw) });
  } catch (err) {
    self.postMessage({
      ok: false,
      result: false,
      error: err && err.message ? String(err.message) : String(err)
    });
  }
};
`;

export function buildSandboxContext(
  base: EnemyBase,
  resources: ResourceSnapshot,
  guardrails: SafetyGuardrails
): SandboxContext {
  return {
    base: {
      id: base.id,
      villageName: base.villageName,
      thLevel: base.thLevel,
      gold: base.gold,
      elixir: base.elixir,
      trophyOffer: base.trophyOffer,
      isDead: base.isDead,
      thExposed: base.thExposed,
      defensePower: base.defensePower,
    },
    army: {
      readiness: resources.armyReadiness,
    },
    resources: { ...resources },
    guardrails: { ...guardrails },
  };
}

/**
 * Executes user-supplied JavaScript predicate inside an isolated Web Worker
 * with a strict wall-clock timeout. Any infinite loop (e.g., `while(true){}`)
 * is terminated via `worker.terminate()` without freezing the main UI thread.
 */
export function evaluateConditionInSandbox(
  code: string,
  context: SandboxContext,
  timeoutMs = 180
): Promise<SandboxEvalResult> {
  const start = performance.now();

  if (typeof Worker === 'undefined') {
    return Promise.resolve({
      ok: false,
      result: false,
      timedOut: false,
      durationMs: Math.round(performance.now() - start),
      error: 'Web Worker API unavailable in current runtime.',
    });
  }

  return new Promise((resolve) => {
    const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    const worker = new Worker(blobUrl);
    let settled = false;

    const cleanup = () => {
      try {
        worker.terminate();
      } catch {
        // noop
      }
      URL.revokeObjectURL(blobUrl);
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: false,
        result: false,
        timedOut: true,
        durationMs: Math.round(performance.now() - start),
        error: `Execution timed out after ${timeoutMs}ms (infinite loop or heavy computation terminated safely).`,
      });
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<{ ok: boolean; result: boolean; error?: string }>) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve({
        ok: event.data.ok,
        result: Boolean(event.data.result),
        timedOut: false,
        durationMs: Math.round(performance.now() - start),
        error: event.data.error,
      });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve({
        ok: false,
        result: false,
        timedOut: false,
        durationMs: Math.round(performance.now() - start),
        error: err.message || 'Syntax or runtime error in sandboxed script.',
      });
    };

    worker.postMessage({ code, context });
  });
}
