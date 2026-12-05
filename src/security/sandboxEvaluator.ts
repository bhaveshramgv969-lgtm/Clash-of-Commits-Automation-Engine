import { TIMING } from '../config/constants';
import { EnemyBase, ResourceSnapshot, SafetyGuardrails } from '../types/workflow';
import { sanitizeErrorMessage, validatePredicateCode } from './validators';

/**
 * Read-only frozen snapshot passed into the isolated Web Worker predicate sandbox.
 */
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

/**
 * Result returned by the hardened Web Worker predicate evaluator.
 */
export interface SandboxEvalResult {
  ok: boolean;
  result: boolean;
  timedOut: boolean;
  durationMs: number;
  error?: string;
}

/**
 * Builds an immutable, plain-data context object safe for structured cloning
 * into the Web Worker sandbox.
 *
 * @param base - Scouted enemy village telemetry.
 * @param resources - Player village resource snapshot.
 * @param guardrails - Active safety guardrail bounds.
 * @returns Deep-frozen plain-data sandbox context.
 */
export function buildSandboxContext(
  base: EnemyBase,
  resources: ResourceSnapshot,
  guardrails: SafetyGuardrails
): SandboxContext {
  return Object.freeze({
    base: Object.freeze({
      id: base.id,
      villageName: base.villageName,
      thLevel: base.thLevel,
      gold: base.gold,
      elixir: base.elixir,
      trophyOffer: base.trophyOffer,
      isDead: base.isDead,
      thExposed: base.thExposed,
      defensePower: base.defensePower,
    }),
    army: Object.freeze({
      readiness: resources.armyReadiness,
    }),
    resources: Object.freeze({ ...resources }),
    guardrails: Object.freeze({ ...guardrails }),
  });
}

/**
 * Compiles a hardened, self-contained Blob Worker script with user code embedded
 * inside a strict closure where all network, messaging, global scope, and
 * dynamic code-evaluation identifiers are explicitly shadowed to `undefined`.
 * Avoids `eval`/`new Function` so strict CSP without `'unsafe-eval'` remains intact.
 *
 * @param validatedCode - Token-checked user predicate source code.
 * @returns Hardened JavaScript source string for Blob Worker instantiation.
 */
export function buildHardenedWorkerSource(validatedCode: string): string {
  return `"use strict";
const __workerReply = self.postMessage.bind(self);
self.onmessage = function(event) {
  const payload = event && event.data ? event.data : {};
  const base = Object.freeze(payload.base || {});
  const army = Object.freeze(payload.army || {});
  const resources = Object.freeze(payload.resources || {});
  const guardrails = Object.freeze(payload.guardrails || {});
  const __evaluatePredicate = function(
    base,
    army,
    resources,
    guardrails,
    importScripts,
    fetch,
    XMLHttpRequest,
    WebSocket,
    EventSource,
    postMessage,
    self,
    globalThis,
    window,
    document,
    Function,
    eval,
    setTimeout,
    setInterval
  ) {
    "use strict";
    ${validatedCode}
  };
  try {
    const outcome = __evaluatePredicate(
      base,
      army,
      resources,
      guardrails,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    );
    __workerReply({ ok: true, result: Boolean(outcome) });
  } catch (err) {
    __workerReply({
      ok: false,
      result: false,
      error: err && err.message ? String(err.message) : "Predicate execution failed."
    });
  }
};`;
}

/**
 * Executes a user-supplied JavaScript condition predicate inside a Blob-isolated
 * Web Worker with pre-execution AST/token validation and strict timeout termination.
 * Any infinite loop (e.g., `while(true){}`) is terminated via `worker.terminate()`
 * without blocking the main UI thread.
 *
 * @param code - Custom JavaScript condition snippet.
 * @param context - Frozen telemetry context exposed to the predicate.
 * @param timeoutMs - Maximum execution time in milliseconds before forced termination.
 * @returns Promise resolving to the sanitized evaluation outcome.
 */
export function evaluateConditionInSandbox(
  code: string,
  context: SandboxContext,
  timeoutMs: number = TIMING.SANDBOX_TIMEOUT_MS
): Promise<SandboxEvalResult> {
  const start = performance.now();

  const validation = validatePredicateCode(code);
  if (!validation.ok) {
    return Promise.resolve({
      ok: false,
      result: false,
      timedOut: false,
      durationMs: Math.round(performance.now() - start),
      error: validation.error,
    });
  }

  if (typeof Worker === 'undefined' || typeof Blob === 'undefined') {
    return Promise.resolve({
      ok: false,
      result: false,
      timedOut: false,
      durationMs: Math.round(performance.now() - start),
      error: 'Isolated Web Worker runtime unavailable in current environment.',
    });
  }

  return new Promise((resolve) => {
    const workerSource = buildHardenedWorkerSource(validation.code);
    const blob = new Blob([workerSource], { type: 'application/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    const worker = new Worker(blobUrl);
    let settled = false;

    const cleanup = () => {
      try {
        worker.terminate();
      } catch {
        settled = true;
      }
      URL.revokeObjectURL(blobUrl);
    };

    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: false,
        result: false,
        timedOut: true,
        durationMs: Math.round(performance.now() - start),
        error: `Execution timed out after ${timeoutMs}ms (worker terminated safely).`,
      });
    }, timeoutMs);

    worker.onmessage = (
      event: MessageEvent<{ ok: boolean; result: boolean; error?: string }>
    ) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      cleanup();
      resolve({
        ok: Boolean(event.data?.ok),
        result: Boolean(event.data?.result),
        timedOut: false,
        durationMs: Math.round(performance.now() - start),
        error: event.data?.error ? sanitizeErrorMessage(event.data.error) : undefined,
      });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      cleanup();
      resolve({
        ok: false,
        result: false,
        timedOut: false,
        durationMs: Math.round(performance.now() - start),
        error: sanitizeErrorMessage(err.message || 'Syntax error in condition script.'),
      });
    };

    worker.postMessage(context);
  });
}
