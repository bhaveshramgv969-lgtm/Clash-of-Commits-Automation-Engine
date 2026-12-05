import { INITIAL_GUARDRAILS, INITIAL_RESOURCES, LIMITS } from '../config/constants';
import {
  EnemyBase,
  EnginePhase,
  ExecutionCheckpoint,
  PersistedEngineState,
  RaidLogEntry,
  RaidLogStatus,
  ResourceSnapshot,
  SafetyGuardrails,
} from '../types/workflow';

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const VALID_ENGINE_PHASES = new Set<EnginePhase>([
  'IDLE',
  'RUNNING',
  'PAUSED',
  'CRASH_RECOVERING',
  'CONNECTION_LOST',
  'COMPLETED',
  'GUARDRAIL_HALTED',
]);

const VALID_LOG_STATUSES = new Set<RaidLogStatus>([
  'SUCCESS',
  'SKIPPED',
  'SAFETY_BLOCKED',
  'RECOVERED',
  'INTERRUPTED',
  'HALTED',
]);

const FORBIDDEN_SANDBOX_IDENTIFIERS = new Set([
  'importScripts',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'postMessage',
  'onmessage',
  'globalThis',
  'self',
  'window',
  'document',
  'Function',
  'eval',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'navigator',
  'location',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'Reflect',
  'Proxy',
  '__proto__',
  'constructor',
  'prototype',
  'process',
  'require',
  'module',
  'exports',
]);

/**
 * Checks whether a value is a plain non-null object (excluding arrays).
 *
 * @param val - Unknown runtime value to inspect.
 * @returns True if `val` is a non-null, non-array object.
 */
function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Recursively inspects an unknown structure for prototype-pollution keys
 * (`__proto__`, `constructor`, `prototype`).
 *
 * @param value - Parsed JSON or untrusted object to scan.
 * @param visited - WeakSet tracking already visited object references.
 * @returns True if any forbidden prototype key is present anywhere in the structure.
 */
export function hasPrototypePollution(
  value: unknown,
  visited: WeakSet<object> = new WeakSet()
): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (visited.has(value)) return false;
  visited.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasPrototypePollution(item, visited)) return true;
    }
    return false;
  }

  for (const key of Object.getOwnPropertyNames(value)) {
    if (PROTOTYPE_POLLUTION_KEYS.has(key)) return true;
    const nested = (value as Record<string, unknown>)[key];
    if (hasPrototypePollution(nested, visited)) return true;
  }

  return false;
}

/**
 * Parses a JSON string safely while rejecting oversized payloads and
 * prototype-polluting keys (`__proto__`, `constructor`, `prototype`).
 *
 * @template T - Expected parsed output type.
 * @param raw - Raw serialized JSON string.
 * @param maxBytes - Maximum permitted string length (default 512,000 chars).
 * @returns Discriminated result containing parsed data or a sanitized error string.
 */
export function safeJsonParse<T>(
  raw: string,
  maxBytes = 512_000
): { ok: true; data: T } | { ok: false; error: string } {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { ok: false, error: 'Empty or non-string JSON payload.' };
  }
  if (raw.length > maxBytes) {
    return { ok: false, error: 'JSON payload exceeds maximum allowed size.' };
  }

  try {
    let polluted = false;
    const parsed = JSON.parse(raw, (key, val) => {
      if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
        polluted = true;
      }
      return val;
    }) as unknown;

    if (polluted || hasPrototypePollution(parsed)) {
      return { ok: false, error: 'Rejected unsafe payload containing prototype-pollution keys.' };
    }

    return { ok: true, data: parsed as T };
  } catch {
    return { ok: false, error: 'Malformed JSON payload rejected.' };
  }
}

/**
 * Strips stack traces, file paths, and internal line/column metadata from errors
 * before surfacing messages to UI logs or screen-reader announcements.
 *
 * @param err - Caught error value or string.
 * @returns Sanitized, single-line user-safe error summary.
 */
export function sanitizeErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : 'Unexpected execution error.';

  const firstLine = raw.split(/\r?\n/)[0] ?? 'Execution error.';
  const stripped = firstLine
    .replace(/\bhttps?:\/\/[^\s)]+/gi, '[url]')
    .replace(/\bblob:[^\s)]+/gi, '[worker]')
    .replace(/(?:\/[\w.-]+)+:\d+:\d+/g, '[internal]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stripped) return 'Execution error.';
  return stripped.length > LIMITS.MAX_ERROR_MSG_LENGTH
    ? `${stripped.slice(0, LIMITS.MAX_ERROR_MSG_LENGTH - 3)}...`
    : stripped;
}

/**
 * Validates and clamps a finite non-negative integer within `[min, max]`.
 *
 * @param value - Input value to check.
 * @param min - Inclusive lower bound.
 * @param max - Inclusive upper bound.
 * @param fallback - Value returned when input is non-finite or non-numeric.
 * @returns Clamped integer within `[min, max]`.
 */
export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
}

/**
 * Validates and sanitizes Hard Safety Guardrail configuration inputs.
 * Defaults `zeroGemSpendLock` to `true` unless explicitly set to boolean `false`.
 *
 * @param input - Partial or untrusted guardrail object.
 * @returns Validated and clamped `SafetyGuardrails` object.
 */
export function validateGuardrails(input: unknown): SafetyGuardrails {
  if (!isRecord(input) || hasPrototypePollution(input)) {
    return { ...INITIAL_GUARDRAILS };
  }

  return {
    zeroGemSpendLock:
      typeof input.zeroGemSpendLock === 'boolean'
        ? input.zeroGemSpendLock
        : INITIAL_GUARDRAILS.zeroGemSpendLock,
    maxRaidLimit: clampInt(
      input.maxRaidLimit,
      LIMITS.MIN_RAID_LIMIT,
      LIMITS.MAX_RAID_LIMIT,
      INITIAL_GUARDRAILS.maxRaidLimit
    ),
    minTrophyFloor: clampInt(
      input.minTrophyFloor,
      LIMITS.MIN_TROPHY_FLOOR,
      LIMITS.MAX_TROPHY_FLOOR,
      INITIAL_GUARDRAILS.minTrophyFloor
    ),
  };
}

/**
 * Validates a template identifier against an explicit allowlist.
 *
 * @param templateId - Candidate template identifier.
 * @param allowedIds - Non-empty allowlist of valid template IDs.
 * @returns Verified template ID or the first allowlisted default.
 * @throws {Error} When `allowedIds` is empty.
 */
export function validateTemplateId(templateId: unknown, allowedIds: readonly string[]): string {
  if (allowedIds.length === 0) {
    throw new Error('Template allowlist must contain at least one ID.');
  }
  if (typeof templateId === 'string' && allowedIds.includes(templateId)) {
    return templateId;
  }
  return allowedIds[0];
}

/**
 * Validates custom JavaScript condition predicate code before Worker compilation.
 * Enforces length bounds, delimiter balance, and blocks forbidden network, global,
 * reflection, and prototype-access tokens.
 *
 * @param code - User-supplied predicate string.
 * @returns Validation status and either normalized code or a sanitized rejection reason.
 */
export function validatePredicateCode(
  code: unknown
): { ok: true; code: string } | { ok: false; error: string } {
  if (typeof code !== 'string') {
    return { ok: false, error: 'Condition script must be a string.' };
  }
  const trimmed = code.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Condition script cannot be empty.' };
  }
  if (code.length > LIMITS.MAX_PREDICATE_LENGTH) {
    return {
      ok: false,
      error: `Condition script exceeds ${LIMITS.MAX_PREDICATE_LENGTH} character limit.`,
    };
  }

  // Strip comments and string literals before scanning identifiers & bracket balance
  const withoutCommentsAndStrings = code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, ' ');

  const identifiers = withoutCommentsAndStrings.match(/\b[A-Za-z_$][A-Za-z0-9_$]*\b/g) ?? [];
  for (const token of identifiers) {
    if (FORBIDDEN_SANDBOX_IDENTIFIERS.has(token)) {
      return {
        ok: false,
        error: `Blocked forbidden token "${token}" in sandboxed evaluator.`,
      };
    }
  }

  // Verify balanced braces, brackets, and parentheses outside comments/strings
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  for (const ch of withoutCommentsAndStrings) {
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth -= 1;
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth -= 1;
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth -= 1;

    if (parenDepth < 0 || braceDepth < 0 || bracketDepth < 0) {
      return { ok: false, error: 'Unbalanced delimiter in condition script.' };
    }
  }

  if (parenDepth !== 0 || braceDepth !== 0 || bracketDepth !== 0) {
    return { ok: false, error: 'Unclosed parenthesis, bracket, or brace in condition script.' };
  }

  return { ok: true, code };
}

/**
 * Validates a `ResourceSnapshot` payload from untrusted storage.
 *
 * @param raw - Unknown object representing village resources.
 * @returns Validated `ResourceSnapshot` or null when malformed.
 */
export function validateResourceSnapshot(raw: unknown): ResourceSnapshot | null {
  if (!isRecord(raw) || hasPrototypePollution(raw)) return null;

  const fields: Array<keyof ResourceSnapshot> = [
    'gold',
    'elixir',
    'gems',
    'trophies',
    'armyReadiness',
    'wallsUpgraded',
  ];

  for (const f of fields) {
    const val = raw[f];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > LIMITS.MAX_RESOURCE_VALUE) {
      return null;
    }
  }

  return {
    gold: Math.round(raw.gold as number),
    elixir: Math.round(raw.elixir as number),
    gems: Math.round(raw.gems as number),
    trophies: Math.round(raw.trophies as number),
    armyReadiness: clampInt(raw.armyReadiness, 0, 100, INITIAL_RESOURCES.armyReadiness),
    wallsUpgraded: Math.round(raw.wallsUpgraded as number),
  };
}

/**
 * Validates a serialized `ExecutionCheckpoint` record.
 *
 * @param raw - Untrusted checkpoint record parsed from `localStorage`.
 * @returns Validated `ExecutionCheckpoint` or null if schema/bounds checks fail.
 */
export function validateCheckpoint(raw: unknown): ExecutionCheckpoint | null {
  if (!isRecord(raw) || hasPrototypePollution(raw)) return null;

  if (
    typeof raw.run_id !== 'string' ||
    raw.run_id.length === 0 ||
    raw.run_id.length > 96 ||
    typeof raw.step_id !== 'string' ||
    raw.step_id.length === 0 ||
    raw.step_id.length > 96 ||
    typeof raw.node_label !== 'string' ||
    raw.node_label.length === 0 ||
    raw.node_label.length > 160 ||
    (raw.status !== 'PENDING' && raw.status !== 'DONE') ||
    typeof raw.raid_index !== 'number' ||
    !Number.isInteger(raw.raid_index) ||
    raw.raid_index < 1 ||
    typeof raw.iteration !== 'number' ||
    !Number.isInteger(raw.iteration) ||
    raw.iteration < 1 ||
    typeof raw.idempotency_key !== 'string' ||
    raw.idempotency_key.length === 0 ||
    raw.idempotency_key.length > 256 ||
    typeof raw.timestamp !== 'number' ||
    !Number.isFinite(raw.timestamp)
  ) {
    return null;
  }

  const resources = validateResourceSnapshot(raw.resources);
  if (!resources) return null;

  let validatedBase: ExecutionCheckpoint['base'] = null;
  if (raw.base !== null && raw.base !== undefined) {
    if (!isRecord(raw.base)) return null;
    if (
      typeof raw.base.id !== 'string' ||
      typeof raw.base.villageName !== 'string' ||
      typeof raw.base.thLevel !== 'number' ||
      typeof raw.base.gold !== 'number' ||
      typeof raw.base.elixir !== 'number' ||
      typeof raw.base.trophyOffer !== 'number' ||
      typeof raw.base.isDead !== 'boolean' ||
      typeof raw.base.thExposed !== 'boolean'
    ) {
      return null;
    }
    validatedBase = {
      id: raw.base.id.slice(0, 64),
      villageName: raw.base.villageName.slice(0, 64),
      thLevel: clampInt(raw.base.thLevel, 1, 20, 11),
      gold: clampInt(raw.base.gold, 0, LIMITS.MAX_RESOURCE_VALUE, 0),
      elixir: clampInt(raw.base.elixir, 0, LIMITS.MAX_RESOURCE_VALUE, 0),
      trophyOffer: clampInt(raw.base.trophyOffer, 0, 100, 20),
      isDead: raw.base.isDead,
      thExposed: raw.base.thExposed,
    };
  }

  return {
    run_id: raw.run_id,
    step_id: raw.step_id,
    node_label: raw.node_label,
    status: raw.status,
    raid_index: raw.raid_index,
    iteration: raw.iteration,
    idempotency_key: raw.idempotency_key,
    timestamp: raw.timestamp,
    resources,
    base: validatedBase,
    outcome_note:
      typeof raw.outcome_note === 'string'
        ? raw.outcome_note.slice(0, LIMITS.MAX_ERROR_MSG_LENGTH)
        : undefined,
  };
}

const VALID_BUILDING_TYPES = new Set([
  'townhall',
  'gold_storage',
  'elixir_collector',
  'cannon',
  'archer_tower',
  'mortar',
  'wall',
]);

/**
 * Validates a single `BaseBuilding` object loaded from persisted state.
 *
 * @param raw - Unknown building object.
 * @returns Validated `BaseBuilding` or null when malformed.
 */
function validateBaseBuilding(raw: unknown): EnemyBase['buildings'][number] | null {
  if (!isRecord(raw) || hasPrototypePollution(raw)) return null;
  if (
    typeof raw.id !== 'string' ||
    typeof raw.type !== 'string' ||
    !VALID_BUILDING_TYPES.has(raw.type) ||
    typeof raw.gx !== 'number' ||
    !Number.isFinite(raw.gx) ||
    typeof raw.gy !== 'number' ||
    !Number.isFinite(raw.gy) ||
    typeof raw.hp !== 'number' ||
    !Number.isFinite(raw.hp) ||
    typeof raw.maxHp !== 'number' ||
    !Number.isFinite(raw.maxHp) ||
    typeof raw.lootGold !== 'number' ||
    !Number.isFinite(raw.lootGold) ||
    typeof raw.lootElixir !== 'number' ||
    !Number.isFinite(raw.lootElixir) ||
    typeof raw.destroyed !== 'boolean'
  ) {
    return null;
  }

  return {
    id: raw.id.slice(0, 64),
    type: raw.type as EnemyBase['buildings'][number]['type'],
    gx: raw.gx,
    gy: raw.gy,
    hp: Math.max(0, raw.hp),
    maxHp: Math.max(1, raw.maxHp),
    lootGold: Math.max(0, raw.lootGold),
    lootElixir: Math.max(0, raw.lootElixir),
    destroyed: raw.destroyed,
  };
}

/**
 * Validates an `EnemyBase` object loaded from persisted state.
 *
 * @param raw - Untrusted enemy base object.
 * @returns Validated `EnemyBase` or null if invalid.
 */
function validateEnemyBase(raw: unknown): EnemyBase | null {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw) || hasPrototypePollution(raw)) return null;

  if (
    typeof raw.id !== 'string' ||
    typeof raw.villageName !== 'string' ||
    typeof raw.thLevel !== 'number' ||
    typeof raw.gold !== 'number' ||
    typeof raw.elixir !== 'number' ||
    typeof raw.trophyOffer !== 'number' ||
    typeof raw.isDead !== 'boolean' ||
    typeof raw.thExposed !== 'boolean' ||
    typeof raw.defensePower !== 'number' ||
    !Array.isArray(raw.buildings)
  ) {
    return null;
  }

  const buildings: EnemyBase['buildings'] = [];
  for (const item of raw.buildings.slice(0, 80)) {
    const valid = validateBaseBuilding(item);
    if (valid) buildings.push(valid);
  }

  return {
    id: raw.id.slice(0, 64),
    villageName: raw.villageName.slice(0, 64),
    thLevel: clampInt(raw.thLevel, 1, 20, 11),
    gold: clampInt(raw.gold, 0, LIMITS.MAX_RESOURCE_VALUE, 0),
    elixir: clampInt(raw.elixir, 0, LIMITS.MAX_RESOURCE_VALUE, 0),
    trophyOffer: clampInt(raw.trophyOffer, 0, 100, 20),
    isDead: raw.isDead,
    thExposed: raw.thExposed,
    defensePower: clampInt(raw.defensePower, 0, 200, 50),
    buildings,
  };
}

/**
 * Validates a `RaidLogEntry` loaded from persisted state.
 *
 * @param raw - Untrusted log entry.
 * @returns Validated `RaidLogEntry` or null if invalid.
 */
function validateRaidLogEntry(raw: unknown): RaidLogEntry | null {
  if (!isRecord(raw) || hasPrototypePollution(raw)) return null;

  if (
    typeof raw.id !== 'string' ||
    typeof raw.raid_index !== 'number' ||
    !Number.isInteger(raw.raid_index) ||
    typeof raw.step_id !== 'string' ||
    typeof raw.node_title !== 'string' ||
    typeof raw.gold_gained !== 'number' ||
    typeof raw.elixir_gained !== 'number' ||
    typeof raw.trophy_delta !== 'number' ||
    typeof raw.destruction_pct !== 'number' ||
    typeof raw.stars !== 'number' ||
    typeof raw.status !== 'string' ||
    !VALID_LOG_STATUSES.has(raw.status as RaidLogStatus) ||
    typeof raw.message !== 'string' ||
    typeof raw.timestamp !== 'number' ||
    typeof raw.idempotency_key !== 'string'
  ) {
    return null;
  }

  const cp = validateCheckpoint(raw.checkpoint_snapshot);
  if (!cp) return null;

  return {
    id: raw.id.slice(0, 96),
    raid_index: Math.max(1, raw.raid_index),
    step_id: raw.step_id.slice(0, 96),
    node_title: raw.node_title.slice(0, 160),
    gold_gained: clampInt(raw.gold_gained, 0, LIMITS.MAX_RESOURCE_VALUE, 0),
    elixir_gained: clampInt(raw.elixir_gained, 0, LIMITS.MAX_RESOURCE_VALUE, 0),
    trophy_delta: clampInt(raw.trophy_delta, -100, 100, 0),
    destruction_pct: clampInt(raw.destruction_pct, 0, 100, 0),
    stars: clampInt(raw.stars, 0, 3, 0),
    status: raw.status as RaidLogStatus,
    message: raw.message.slice(0, 280),
    timestamp: raw.timestamp,
    idempotency_key: raw.idempotency_key.slice(0, 256),
    checkpoint_snapshot: cp,
  };
}

/**
 * Validates a full `PersistedEngineState` snapshot hydrated from `localStorage`.
 *
 * @param raw - Untrusted parsed engine state object.
 * @param allowedTemplateIds - Allowlist of known template IDs.
 * @returns Validated `PersistedEngineState` or null if corrupted or tampered.
 */
export function validatePersistedEngineState(
  raw: unknown,
  allowedTemplateIds: readonly string[]
): PersistedEngineState | null {
  if (!isRecord(raw) || hasPrototypePollution(raw)) return null;

  if (
    typeof raw.run_id !== 'string' ||
    raw.run_id.length === 0 ||
    raw.run_id.length > 96 ||
    typeof raw.phase !== 'string' ||
    !VALID_ENGINE_PHASES.has(raw.phase as EnginePhase) ||
    typeof raw.current_step_id !== 'string' ||
    raw.current_step_id.length === 0 ||
    typeof raw.raid_index !== 'number' ||
    !Number.isInteger(raw.raid_index) ||
    raw.raid_index < 1 ||
    typeof raw.iteration !== 'number' ||
    !Number.isInteger(raw.iteration) ||
    raw.iteration < 1 ||
    typeof raw.raids_completed !== 'number' ||
    !Number.isInteger(raw.raids_completed) ||
    raw.raids_completed < 0 ||
    typeof raw.updated_at !== 'number' ||
    !Number.isFinite(raw.updated_at)
  ) {
    return null;
  }

  const resources = validateResourceSnapshot(raw.resources);
  if (!resources) return null;

  const guardrails = validateGuardrails(raw.guardrails);
  const templateId = validateTemplateId(raw.template_id, allowedTemplateIds);

  const logsRaw = Array.isArray(raw.logs) ? raw.logs : [];
  const validLogs: RaidLogEntry[] = [];
  for (const item of logsRaw) {
    const validated = validateRaidLogEntry(item);
    if (validated) validLogs.push(validated);
  }

  const evalCode =
    typeof raw.custom_evaluator_code === 'string' &&
    raw.custom_evaluator_code.length <= LIMITS.MAX_PREDICATE_LENGTH
      ? raw.custom_evaluator_code
      : '';

  return {
    run_id: raw.run_id,
    template_id: templateId,
    phase: raw.phase as EnginePhase,
    current_step_id: raw.current_step_id,
    raid_index: raw.raid_index,
    iteration: raw.iteration,
    raids_completed: raw.raids_completed,
    total_gold_looted: 0,
    total_elixir_looted: 0,
    resources,
    current_base: validateEnemyBase(raw.current_base),
    guardrails,
    logs: validLogs,
    custom_evaluator_code: evalCode,
    updated_at: raw.updated_at,
  };
}
