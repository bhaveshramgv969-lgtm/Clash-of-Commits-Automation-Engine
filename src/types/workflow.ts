export type NodeKind = 'trigger' | 'action' | 'condition' | 'loop';

export type NodeRuntimeState =
  | 'idle'
  | 'running'
  | 'done'
  | 'paused'
  | 'blocked'
  | 'recovering';

export type EnginePhase =
  | 'IDLE'
  | 'RUNNING'
  | 'PAUSED'
  | 'CRASH_RECOVERING'
  | 'CONNECTION_LOST'
  | 'COMPLETED'
  | 'GUARDRAIL_HALTED';

export interface NodeConfig {
  code?: string;
  deploymentPattern?: 'BARCH_PERIMETER' | 'GIANT_WIZARD_CORE' | 'SNEAKY_GOBLIN_SNIPE';
  gemCostAttempt?: number;
  wallDumpThreshold?: number;
  stepActionTag?: string;
}

export interface WorkflowNode {
  id: string;
  kind: NodeKind;
  title: string;
  subtitle: string;
  x: number;
  y: number;
  config: NodeConfig;
}

export interface WorkflowEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  branch?: 'yes' | 'no' | 'default';
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface ResourceSnapshot {
  gold: number;
  elixir: number;
  gems: number;
  trophies: number;
  armyReadiness: number;
  wallsUpgraded: number;
}

export interface BaseBuilding {
  id: string;
  type: 'townhall' | 'gold_storage' | 'elixir_collector' | 'cannon' | 'archer_tower' | 'mortar' | 'wall';
  gx: number;
  gy: number;
  hp: number;
  maxHp: number;
  lootGold: number;
  lootElixir: number;
  destroyed: boolean;
}

export interface EnemyBase {
  id: string;
  villageName: string;
  thLevel: number;
  gold: number;
  elixir: number;
  trophyOffer: number;
  isDead: boolean;
  thExposed: boolean;
  defensePower: number;
  buildings: BaseBuilding[];
}

export interface ExecutionCheckpoint {
  run_id: string;
  step_id: string;
  node_label: string;
  status: 'PENDING' | 'DONE';
  raid_index: number;
  iteration: number;
  idempotency_key: string;
  timestamp: number;
  resources: ResourceSnapshot;
  base: {
    id: string;
    villageName: string;
    thLevel: number;
    gold: number;
    elixir: number;
    trophyOffer: number;
    isDead: boolean;
    thExposed: boolean;
  } | null;
  outcome_note?: string;
}

export type RaidLogStatus =
  | 'SUCCESS'
  | 'SKIPPED'
  | 'SAFETY_BLOCKED'
  | 'RECOVERED'
  | 'INTERRUPTED'
  | 'HALTED';

export interface RaidLogEntry {
  id: string;
  raid_index: number;
  step_id: string;
  node_title: string;
  gold_gained: number;
  elixir_gained: number;
  trophy_delta: number;
  destruction_pct: number;
  stars: number;
  status: RaidLogStatus;
  message: string;
  timestamp: number;
  idempotency_key: string;
  checkpoint_snapshot: ExecutionCheckpoint;
}

export interface SafetyGuardrails {
  zeroGemSpendLock: boolean;
  maxRaidLimit: number;
  minTrophyFloor: number;
}

export interface PersistedEngineState {
  run_id: string;
  template_id: string;
  phase: EnginePhase;
  current_step_id: string;
  raid_index: number;
  iteration: number;
  raids_completed: number;
  total_gold_looted: number;
  total_elixir_looted: number;
  resources: ResourceSnapshot;
  current_base: EnemyBase | null;
  guardrails: SafetyGuardrails;
  logs: RaidLogEntry[];
  custom_evaluator_code: string;
  updated_at: number;
}

export interface VerificationTestResult {
  id: string;
  name: string;
  category: string;
  passed: boolean;
  durationMs: number;
  detail: string;
}
