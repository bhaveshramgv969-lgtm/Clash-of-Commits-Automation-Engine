import { ResourceSnapshot, SafetyGuardrails } from '../types/workflow';

/**
 * Storage keys used for durable step checkpointing and state hydration.
 */
export const STORAGE_KEYS = {
  CHECKPOINTS: 'execution_checkpoints',
  ENGINE_STATE: 'clashflow_engine_state',
  TEST_CHECKPOINTS: '__clashflow_self_test_checkpoints',
} as const;

/**
 * Execution timing budgets and animation intervals (in milliseconds or seconds).
 */
export const TIMING = {
  STEP_PACING_MS: 950,
  CRASH_RECOVERY_DELAY_MS: 850,
  PAGE_RELOAD_RESUME_DELAY_MS: 900,
  RECONNECT_COUNTDOWN_SEC: 3,
  RECONNECT_TICK_MS: 1000,
  SANDBOX_TIMEOUT_MS: 180,
  COPY_FEEDBACK_MS: 1500,
  MAX_FRAME_DELTA_SEC: 0.05,
} as const;

/**
 * Canvas dimensions and node geometry constants for the workflow and battle views.
 */
export const GEOMETRY = {
  WORKFLOW_NODE_WIDTH: 216,
  WORKFLOW_NODE_HEIGHT: 104,
  WORKFLOW_CANVAS_HEIGHT: 396,
  WORKFLOW_CANVAS_MIN_WIDTH: 810,
  WORKFLOW_MIN_X: 12,
  WORKFLOW_MIN_Y: 16,
  WORKFLOW_MAX_Y: 280,
  WORKFLOW_KEY_STEP_PX: 12,
  WORKFLOW_KEY_SHIFT_STEP_PX: 24,
  BATTLE_CANVAS_WIDTH: 540,
  BATTLE_CANVAS_HEIGHT: 310,
  GRID_LEFT: 56,
  GRID_TOP: 26,
  GRID_WIDTH: 428,
  GRID_HEIGHT: 258,
  GRID_DIVISIONS: 10,
} as const;

/**
 * Persistence and UI history retention limits.
 */
export const RETENTION = {
  MAX_STORED_CHECKPOINTS: 250,
  MAX_LOG_ENTRIES: 120,
} as const;

/**
 * Guardrail and input validation boundary limits.
 */
export const LIMITS = {
  MIN_RAID_LIMIT: 1,
  MAX_RAID_LIMIT: 100,
  MIN_TROPHY_FLOOR: 0,
  MAX_TROPHY_FLOOR: 6000,
  TROPHY_FLOOR_STEP: 50,
  MAX_PREDICATE_LENGTH: 2048,
  MAX_ERROR_MSG_LENGTH: 180,
  MAX_RESOURCE_VALUE: 100_000_000,
  DEFAULT_GEM_BOOST_COST: 25,
} as const;

/**
 * Combat simulation and loot calculation tuning constants.
 */
export const SIMULATION = {
  FULL_ARMY_READINESS: 100,
  POST_RAID_ARMY_READINESS: 35,
  DEAD_BASE_LOOT_EFFICIENCY: 0.88,
  ACTIVE_BASE_LOOT_EFFICIENCY: 0.62,
  TROPHY_PUSH_TWO_STAR_RATIO: 0.72,
  TROPHY_PUSH_ONE_STAR_RATIO: 0.45,
  DEAD_BASE_WIN_TROPHY_RATIO: 0.35,
  DEAD_BASE_LOSS_TROPHY_DELTA: -8,
  TWO_STAR_DESTRUCTION_PCT: 68,
  ONE_STAR_DESTRUCTION_PCT: 54,
  FARM_WIN_DESTRUCTION_PCT: 56,
  FARM_LOSS_DESTRUCTION_PCT: 42,
  DEFAULT_WALL_DUMP_THRESHOLD: 4_000_000,
  TROPHY_PUSH_WALL_DUMP_THRESHOLD: 3_500_000,
  WALL_UPGRADE_COST: 1_000_000,
  TROOP_COUNT_PER_WAVE: 26,
  GIANT_SPEED_PX: 42,
  INFANTRY_SPEED_PX: 76,
  SCANLINE_SPEED_PX: 190,
  MAX_FLOATING_LOOT_LABELS: 14,
} as const;

/**
 * Initial player village resource state.
 */
export const INITIAL_RESOURCES: ResourceSnapshot = {
  gold: 2_450_000,
  elixir: 2_180_000,
  gems: 1_420,
  trophies: 2_140,
  armyReadiness: SIMULATION.FULL_ARMY_READINESS,
  wallsUpgraded: 14,
};

/**
 * Default Hard Safety Guardrail configuration (Zero-Gem-Spend Lock enabled by default).
 */
export const INITIAL_GUARDRAILS: SafetyGuardrails = {
  zeroGemSpendLock: true,
  maxRaidLimit: 10,
  minTrophyFloor: 1800,
};
