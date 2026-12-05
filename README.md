# ClashFlow — Unbreakable CoC Raid Automation Engine

A fault-tolerant, n8n-style visual workflow automation engine and live simulated battle testbed built with **React 19**, **TypeScript**, **Tailwind CSS v4**, and **HTML5 Canvas** for **Hack2Skill: Clash of Commits (PS-WEB-02)**.

---

## Architecture Overview

```text
src/
├── config/
│   └── constants.ts           # Centralized timings, geometry, storage keys, limits, & simulation math
├── security/
│   ├── validators.ts          # Runtime schema validation, prototype-pollution guards, & predicate AST/token guard
│   └── sandboxEvaluator.ts    # Blob-isolated Web Worker with global shadowing & strict 180ms timeout termination
├── engine/
│   ├── checkpointStore.ts     # Schema-validated localStorage execution_checkpoints persistence & recovery planner
│   ├── guardrails.ts          # Zero-Gem-Spend lock (UI + reducer invariant), Max Raid Limit, & Trophy Floor
│   ├── workflowEngine.ts      # Pure deterministic step transition & idempotent state reducer
│   └── useWorkflowEngine.ts   # React orchestration hook for pacing, chaos simulation, & auto-resume
├── components/
│   ├── HeaderBar.tsx          # Execution toolbar, Chaos Testing controls, & Verification trigger
│   ├── WorkflowCanvas.tsx     # Draggable + keyboard-accessible node graph with dynamic SVG Bezier edges
│   ├── NodeInspectorPanel.tsx # Sandboxed JS predicate editor & Hard Safety Guardrails panel
│   ├── BattleCanvas.tsx       # 60fps HTML5 Canvas village battle simulator & Connection Lost overlay
│   ├── ExecutionLogPanel.tsx  # Filterable Raid-by-Raid execution history
│   ├── StepReplayDrawer.tsx   # Accessible slide-over JSON checkpoint snapshot inspector
│   └── VerificationModal.tsx  # Live in-app rubric assertion runner
├── data/
│   └── templates.ts           # Starter workflows ("Standard Dead-Base Farming" & "Trophy Push & Safe Farm")
└── tests/
    ├── engine.test.ts         # Vitest unit & security test suite
    └── verificationSuite.ts   # In-browser rubric verification suite
```

---

## Fault-Tolerant Checkpoint Schema & Recovery

Every step transition persists a validated `ExecutionCheckpoint` record to `localStorage` under `execution_checkpoints`:

```json
{
  "run_id": "run-m4x9a2-k9f1",
  "step_id": "node-action-deploy",
  "node_label": "Execute Saved Deployment Pattern",
  "status": "DONE",
  "raid_index": 2,
  "iteration": 3,
  "idempotency_key": "run-m4x9a2-k9f1:raid-2:step-node-action-deploy:iter-3",
  "timestamp": 1764890000000,
  "resources": {
    "gold": 3120000,
    "elixir": 2840000,
    "gems": 1420,
    "trophies": 2154,
    "armyReadiness": 35,
    "wallsUpgraded": 14
  },
  "base": {
    "id": "base-abc123",
    "villageName": "Mossy Outpost",
    "thLevel": 11,
    "gold": 540000,
    "elixir": 510000,
    "trophyOffer": 21,
    "isDead": true,
    "thExposed": false
  }
}
```

### Recovery Guarantees
1. **Write-Ahead `PENDING` -> `DONE` Transitions:** Before mutating village resources or advancing the graph, the engine persists a `PENDING` checkpoint and updates it to `DONE` upon completion.
2. **Idempotent Deduplication:** On crash recovery or page reload, `computeRecoveryPlan()` skips all `DONE` steps and resumes directly from the interrupted step. `executeWorkflowStep()` checks `isCheckpointDone(idempotencyKey)` so completed raids or loot rewards are never double-counted.
3. **Chaos Testing Controls:**
   - **Simulate Hard Crash:** Immediately halts timers, wipes volatile React in-memory state, inspects `execution_checkpoints`, and resumes cleanly from the exact interrupted step.
   - **Inject "Connection Lost":** Displays a blocking `alertdialog` modal over the `<canvas>`, pauses execution safely at the active checkpoint, runs a 3-second reconnect handshake (or immediate manual reconnect), and resumes without losing progress.

---

## Security Controls & Threat Model

- **Prototype Pollution & Tampered Storage Rejection (`src/security/validators.ts`):** All `localStorage` reads pass through `safeJsonParse()` and strict structural validators (`validateCheckpoint`, `validatePersistedEngineState`), rejecting payloads containing `__proto__`, `constructor`, `prototype`, negative/non-finite resources, or invalid enum values.
- **Hardened Web Worker Sandbox (`src/security/sandboxEvaluator.ts`):**
  - Pre-execution AST/token validation (`validatePredicateCode`) enforces a `2048`-character cap, balanced delimiters, and blocks `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts`, `postMessage`, `globalThis`, `self`, `window`, `document`, `Function`, `eval`, `Reflect`, and `Proxy`.
  - Validated predicates compile into a `Blob` Web Worker closure without using `eval` or `new Function`, explicitly shadowing all global/network identifiers to `undefined` and freezing input snapshots (`Object.freeze`).
  - Infinite loops (`while(true){}`) are forcefully terminated via `worker.terminate()` after `180ms` without blocking the UI thread.
- **Dual-Layer Zero-Gem-Spend Circuit Breaker (`src/engine/guardrails.ts`):** Enforced both before action execution (`checkGemSpendGuardrail`) and as a state-reducer invariant (`enforceResourceInvariants`) guaranteeing `gems` cannot decrease while `zeroGemSpendLock` is active.
- **Strict CSP & Error Sanitization (`index.html`, `sanitizeErrorMessage`):** Enforces Content Security Policy (`object-src 'none'`, `worker-src 'self' blob:`) and strips stack traces, URLs, and internal paths from surfaced error messages.

---

## Accessibility (WCAG 2.1 AA / WAI-ARIA)

- Semantic landmarks (`<header>`, `<main>`, `<aside>`), skip-to-content link, and live status announcements via `aria-live="polite"`.
- Full keyboard control of workflow nodes (`Tab` to focus, `Enter`/`Space` to inspect, `Arrow` / `Shift+Arrow` keys to reposition) with visible `focus-visible` rings.
- Accessible `alertdialog` / `dialog` modals (`StepReplayDrawer`, `VerificationModal`, Connection Lost overlay) with initial focus management and `Escape` key dismissal.
- Semantic `<table>` structure in `ExecutionLogPanel` paired with `role="tablist"` / `role="tabpanel"` ARIA wiring and explicit icon + text status indicators (no color-only signaling).

---

## Scripts & Verification

```bash
# Run TypeScript type check
npm run lint

# Run strict ESLint rules
npm run eslint

# Run Vitest unit, security & recovery test suite
npm test

# Build production bundle
npm run build
```
