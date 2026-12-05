import { SIMULATION } from '../config/constants';
import { BaseBuilding, EnemyBase, WorkflowTemplate } from '../types/workflow';

export const DEFAULT_DEAD_BASE_EVALUATOR = `// Evaluates scouted base telemetry inside a timeout-protected Web Worker.
// Variables available: base, army, resources, guardrails
return base.gold + base.elixir > 800000 && base.isDead;`;

export const DEFAULT_TROPHY_PUSH_EVALUATOR = `// Targets exposed Town Halls or high trophy offers with solid loot.
// Variables available: base, army, resources, guardrails
return (base.thExposed || base.trophyOffer >= 24) && (base.gold + base.elixir >= 350000);`;

export const STARTER_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'dead-base-farming',
    name: 'Standard Dead-Base Farming',
    description:
      '6-node resilient farming loop targeting inactive villages with full perimeter collectors and automatic wall loot dumping.',
    nodes: [
      {
        id: 'node-trigger-army',
        kind: 'trigger',
        title: 'Verify Army & Spells Ready',
        subtitle: 'Checks camp readiness >= 90% and guards against gem boosts',
        x: 28,
        y: 52,
        config: {
          stepActionTag: 'VERIFY_ARMY',
          gemCostAttempt: 0,
        },
      },
      {
        id: 'node-action-search',
        kind: 'action',
        title: 'Search for Match',
        subtitle: 'Clouds matchmaking scan and extracts enemy base telemetry',
        x: 298,
        y: 52,
        config: {
          stepActionTag: 'SEARCH_MATCH',
        },
      },
      {
        id: 'node-condition-loot',
        kind: 'condition',
        title: 'Gold + Elixir > 800k & Dead Base?',
        subtitle: 'Runs custom JS predicate inside timeout-protected Web Worker',
        x: 568,
        y: 52,
        config: {
          stepActionTag: 'EVALUATE_BASE',
          code: DEFAULT_DEAD_BASE_EVALUATOR,
        },
      },
      {
        id: 'node-action-deploy',
        kind: 'action',
        title: 'Execute Saved Deployment Pattern',
        subtitle: 'Deploys 4-side Barch + Giants wave onto full collectors',
        x: 568,
        y: 238,
        config: {
          stepActionTag: 'DEPLOY_ARMY',
          deploymentPattern: 'BARCH_PERIMETER',
        },
      },
      {
        id: 'node-action-walls',
        kind: 'action',
        title: 'Return Home & Dump Excess Loot into Walls',
        subtitle: 'Collects raid rewards and upgrades walls if storages > 4M',
        x: 298,
        y: 238,
        config: {
          stepActionTag: 'RETURN_DUMP_WALLS',
          wallDumpThreshold: SIMULATION.DEFAULT_WALL_DUMP_THRESHOLD,
        },
      },
      {
        id: 'node-loop-repeat',
        kind: 'loop',
        title: 'Repeat for N Raids',
        subtitle: 'Checks Max Raid Limit & Trophy Floor before next cycle',
        x: 28,
        y: 238,
        config: {
          stepActionTag: 'LOOP_CHECK',
        },
      },
    ],
    edges: [
      {
        id: 'e-1-2',
        from: 'node-trigger-army',
        to: 'node-action-search',
        branch: 'default',
      },
      {
        id: 'e-2-3',
        from: 'node-action-search',
        to: 'node-condition-loot',
        branch: 'default',
      },
      {
        id: 'e-3-2-no',
        from: 'node-condition-loot',
        to: 'node-action-search',
        label: 'No: Click Next (Loop to Search)',
        branch: 'no',
      },
      {
        id: 'e-3-4-yes',
        from: 'node-condition-loot',
        to: 'node-action-deploy',
        label: 'Yes: Deploy Army',
        branch: 'yes',
      },
      {
        id: 'e-4-5',
        from: 'node-action-deploy',
        to: 'node-action-walls',
        branch: 'default',
      },
      {
        id: 'e-5-6',
        from: 'node-action-walls',
        to: 'node-loop-repeat',
        branch: 'default',
      },
      {
        id: 'e-6-1-loop',
        from: 'node-loop-repeat',
        to: 'node-trigger-army',
        label: 'Next Raid Cycle',
        branch: 'default',
      },
    ],
  },
  {
    id: 'trophy-push-safe',
    name: 'Trophy Push & Safe Farm',
    description:
      'High-assurance climbing workflow prioritizing exposed Town Halls, +24 trophy offers, and strict trophy-floor protection.',
    nodes: [
      {
        id: 'node-trigger-army',
        kind: 'trigger',
        title: 'Verify Full War Army & Heroes',
        subtitle: 'Ensures 100% troop capacity and spell factory readiness',
        x: 28,
        y: 52,
        config: {
          stepActionTag: 'VERIFY_ARMY',
          gemCostAttempt: 0,
        },
      },
      {
        id: 'node-action-search',
        kind: 'action',
        title: 'Scout High-Trophy Opponent',
        subtitle: 'Filters upper-league matchmaking targets for trophy delta',
        x: 298,
        y: 52,
        config: {
          stepActionTag: 'SEARCH_MATCH',
        },
      },
      {
        id: 'node-condition-loot',
        kind: 'condition',
        title: 'Exposed TH or >= 24 Trophies?',
        subtitle: 'Sandboxed JS scoring for guaranteed 2-star trophy gain',
        x: 568,
        y: 52,
        config: {
          stepActionTag: 'EVALUATE_BASE',
          code: DEFAULT_TROPHY_PUSH_EVALUATOR,
        },
      },
      {
        id: 'node-action-deploy',
        kind: 'action',
        title: 'Funnel & Core Push Deployment',
        subtitle: 'Giant-Wizard funnel with Rage spell core strike',
        x: 568,
        y: 238,
        config: {
          stepActionTag: 'DEPLOY_ARMY',
          deploymentPattern: 'GIANT_WIZARD_CORE',
        },
      },
      {
        id: 'node-action-walls',
        kind: 'action',
        title: 'Claim Star Bonus & Secure Vault',
        subtitle: 'Banks trophy gain and dumps overflow into defensive walls',
        x: 298,
        y: 238,
        config: {
          stepActionTag: 'RETURN_DUMP_WALLS',
          wallDumpThreshold: SIMULATION.TROPHY_PUSH_WALL_DUMP_THRESHOLD,
        },
      },
      {
        id: 'node-loop-repeat',
        kind: 'loop',
        title: 'Repeat Until Raid Limit',
        subtitle: 'Enforces Minimum Trophy Floor & Max Raid Limit guardrails',
        x: 28,
        y: 238,
        config: {
          stepActionTag: 'LOOP_CHECK',
        },
      },
    ],
    edges: [
      {
        id: 'e-1-2',
        from: 'node-trigger-army',
        to: 'node-action-search',
        branch: 'default',
      },
      {
        id: 'e-2-3',
        from: 'node-action-search',
        to: 'node-condition-loot',
        branch: 'default',
      },
      {
        id: 'e-3-2-no',
        from: 'node-condition-loot',
        to: 'node-action-search',
        label: 'No: Skip Target (Next)',
        branch: 'no',
      },
      {
        id: 'e-3-4-yes',
        from: 'node-condition-loot',
        to: 'node-action-deploy',
        label: 'Yes: Push Core',
        branch: 'yes',
      },
      {
        id: 'e-4-5',
        from: 'node-action-deploy',
        to: 'node-action-walls',
        branch: 'default',
      },
      {
        id: 'e-5-6',
        from: 'node-action-walls',
        to: 'node-loop-repeat',
        branch: 'default',
      },
      {
        id: 'e-6-1-loop',
        from: 'node-loop-repeat',
        to: 'node-trigger-army',
        label: 'Next Push Cycle',
        branch: 'default',
      },
    ],
  },
];

const VILLAGE_NAMES = [
  'Valhalla Ruins',
  'Iron Citadel',
  'Mossy Outpost',
  'Crimson Keep',
  'Obsidian Vault',
  'Abandoned Spire',
  'Forgotten Forge',
  'Emerald Bastion',
  'Dusty Stronghold',
  'Amber Garrison',
];

function createBaseBuildings(gold: number, elixir: number, isDead: boolean, thExposed: boolean): BaseBuilding[] {
  const buildings: BaseBuilding[] = [];
  const collectorShareG = Math.round((gold * 0.68) / 4);
  const storageShareG = Math.round((gold * 0.32) / 2);
  const collectorShareE = Math.round((elixir * 0.68) / 4);
  const storageShareE = Math.round((elixir * 0.32) / 2);

  // Town Hall
  buildings.push({
    id: 'th-1',
    type: 'townhall',
    gx: thExposed ? 8.2 : 5.0,
    gy: thExposed ? 8.0 : 5.0,
    hp: 3400,
    maxHp: 3400,
    lootGold: Math.round(gold * 0.08),
    lootElixir: Math.round(elixir * 0.08),
    destroyed: false,
  });

  // Gold Storages
  const storageCoords = [
    [3.8, 4.1],
    [6.2, 5.9],
  ];
  storageCoords.forEach(([gx, gy], idx) => {
    buildings.push({
      id: `gs-${idx}`,
      type: 'gold_storage',
      gx,
      gy,
      hp: 1600,
      maxHp: 1600,
      lootGold: storageShareG,
      lootElixir: Math.round(storageShareE * 0.4),
      destroyed: false,
    });
  });

  // Perimeter Elixir Collectors & Mines
  const collectorCoords = [
    [1.6, 2.3],
    [8.3, 2.1],
    [1.7, 7.6],
    [8.1, 7.3],
  ];
  collectorCoords.forEach(([gx, gy], idx) => {
    buildings.push({
      id: `ec-${idx}`,
      type: 'elixir_collector',
      gx,
      gy,
      hp: 750,
      maxHp: 750,
      lootGold: collectorShareG,
      lootElixir: collectorShareE,
      destroyed: false,
    });
  });

  // Defenses
  const defenseDefs: Array<{ type: BaseBuilding['type']; gx: number; gy: number; hp: number }> = [
    { type: 'cannon', gx: 3.2, gy: 2.6, hp: isDead ? 550 : 950 },
    { type: 'cannon', gx: 6.8, gy: 7.2, hp: isDead ? 550 : 950 },
    { type: 'archer_tower', gx: 6.9, gy: 2.7, hp: isDead ? 520 : 900 },
    { type: 'archer_tower', gx: 3.1, gy: 7.1, hp: isDead ? 520 : 900 },
    { type: 'mortar', gx: 5.0, gy: 3.3, hp: isDead ? 480 : 850 },
  ];
  defenseDefs.forEach((def, idx) => {
    buildings.push({
      id: `def-${idx}`,
      type: def.type,
      gx: def.gx,
      gy: def.gy,
      hp: def.hp,
      maxHp: def.hp,
      lootGold: 0,
      lootElixir: 0,
      destroyed: false,
    });
  });

  // Wall ring segments
  const wallCoords = [
    [2.5, 2.0], [3.5, 2.0], [4.5, 2.0], [5.5, 2.0], [6.5, 2.0], [7.5, 2.0],
    [2.5, 8.0], [3.5, 8.0], [4.5, 8.0], [5.5, 8.0], [6.5, 8.0], [7.5, 8.0],
    [2.5, 3.0], [2.5, 4.0], [2.5, 5.0], [2.5, 6.0], [2.5, 7.0],
    [7.5, 3.0], [7.5, 4.0], [7.5, 5.0], [7.5, 6.0], [7.5, 7.0],
  ];
  wallCoords.forEach(([gx, gy], idx) => {
    buildings.push({
      id: `wall-${idx}`,
      type: 'wall',
      gx,
      gy,
      hp: 1200,
      maxHp: 1200,
      lootGold: 0,
      lootElixir: 0,
      destroyed: false,
    });
  });

  return buildings;
}

export function generateEnemyBase(forceRichDeadBase = false): EnemyBase {
  const roll = Math.random();
  const isDead = forceRichDeadBase ? true : roll > 0.42;
  const thExposed = !isDead && Math.random() > 0.58;
  const thLevel = 10 + Math.floor(Math.random() * 4);

  let gold: number;
  let elixir: number;
  if (isDead) {
    // Mix of high dead bases (>800k total) and moderate ones so condition branching is visibly demonstrated
    const isRich = forceRichDeadBase || Math.random() > 0.25;
    gold = isRich ? 420000 + Math.floor(Math.random() * 280000) : 220000 + Math.floor(Math.random() * 140000);
    elixir = isRich ? 430000 + Math.floor(Math.random() * 270000) : 210000 + Math.floor(Math.random() * 130000);
  } else {
    gold = 140000 + Math.floor(Math.random() * 240000);
    elixir = 150000 + Math.floor(Math.random() * 240000);
  }

  const trophyOffer = thExposed
    ? 25 + Math.floor(Math.random() * 11)
    : 14 + Math.floor(Math.random() * 19);

  const villageName = VILLAGE_NAMES[Math.floor(Math.random() * VILLAGE_NAMES.length)];

  return {
    id: `base-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    villageName,
    thLevel,
    gold,
    elixir,
    trophyOffer,
    isDead,
    thExposed,
    defensePower: isDead ? 38 : 78 + Math.floor(Math.random() * 20),
    buildings: createBaseBuildings(gold, elixir, isDead, thExposed),
  };
}
