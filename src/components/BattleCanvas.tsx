import { useEffect, useRef } from 'react';
import {
  Coins,
  Droplets,
  Gem,
  Lock,
  RefreshCw,
  Shield,
  Swords,
  Trophy,
  WifiOff,
} from 'lucide-react';
import { GEOMETRY, SIMULATION, TIMING } from '../config/constants';
import { EnemyBase, EnginePhase, ResourceSnapshot } from '../types/workflow';

interface BattleCanvasProps {
  resources: ResourceSnapshot;
  currentBase: EnemyBase | null;
  activeActionTag: string;
  phase: EnginePhase;
  zeroGemLock: boolean;
  deploymentPattern: string;
  onDismissConnectionLost: () => void;
  reconnectCountdownSec: number | null;
}

interface SimTroop {
  x: number;
  y: number;
  kind: 'barb' | 'archer' | 'giant';
  targetX: number;
  targetY: number;
}

interface FloatingLoot {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

interface SpellRing {
  x: number;
  y: number;
  radius: number;
  color: string;
}

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

/**
 * Renders the simulated Clash of Clans village `<canvas>`, live resource HUD,
 * enemy scouting telemetry, and the blocking "Connection Lost" anomaly modal.
 */
export function BattleCanvas({
  resources,
  currentBase,
  activeActionTag,
  phase,
  zeroGemLock,
  deploymentPattern,
  onDismissConnectionLost,
  reconnectCountdownSec,
}: BattleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reconnectBtnRef = useRef<HTMLButtonElement>(null);

  const stateRef = useRef({
    currentBase,
    activeActionTag,
    phase,
    deploymentPattern,
  });

  useEffect(() => {
    stateRef.current = { currentBase, activeActionTag, phase, deploymentPattern };
  }, [currentBase, activeActionTag, phase, deploymentPattern]);

  const simRef = useRef<{
    troops: SimTroop[];
    floats: FloatingLoot[];
    rings: SpellRing[];
    scanY: number;
    battleProgress: number;
    lastActionTag: string;
    lastBaseId: string;
  }>({
    troops: [],
    floats: [],
    rings: [],
    scanY: 0,
    battleProgress: 0,
    lastActionTag: '',
    lastBaseId: '',
  });

  useEffect(() => {
    if (phase === 'CONNECTION_LOST') {
      reconnectBtnRef.current?.focus();
    }
  }, [phase]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();

    const spawnTroops = (base: EnemyBase, pattern: string) => {
      const troops: SimTroop[] = [];
      const targets = base.buildings.filter((b) => b.type !== 'wall');

      for (let i = 0; i < SIMULATION.TROOP_COUNT_PER_WAVE; i++) {
        const side = i % 4;
        let sx: number;
        let sy: number;
        if (pattern === 'GIANT_WIZARD_CORE') {
          sx = i % 2 === 0 ? 70 + Math.random() * 60 : 410 + Math.random() * 60;
          sy = 270 + Math.random() * 25;
        } else if (side === 0) {
          sx = 50 + Math.random() * 440;
          sy = 22;
        } else if (side === 1) {
          sx = 515;
          sy = 25 + Math.random() * 260;
        } else if (side === 2) {
          sx = 50 + Math.random() * 440;
          sy = 290;
        } else {
          sx = 25;
          sy = 25 + Math.random() * 260;
        }

        const t = targets.length > 0 ? targets[i % targets.length] : { gx: 5, gy: 5 };
        const tx = GEOMETRY.GRID_LEFT + (t.gx / GEOMETRY.GRID_DIVISIONS) * GEOMETRY.GRID_WIDTH;
        const ty = GEOMETRY.GRID_TOP + (t.gy / GEOMETRY.GRID_DIVISIONS) * GEOMETRY.GRID_HEIGHT;

        const kind: SimTroop['kind'] =
          i % 6 === 0 ? 'giant' : i % 2 === 0 ? 'archer' : 'barb';

        troops.push({ x: sx, y: sy, kind, targetX: tx, targetY: ty });
      }

      simRef.current.troops = troops;
      simRef.current.rings = [
        { x: 270, y: 155, radius: 18, color: 'rgba(168, 85, 247, 0.45)' },
        { x: 180, y: 120, radius: 14, color: 'rgba(250, 204, 21, 0.35)' },
      ];
      simRef.current.floats = [];
      simRef.current.battleProgress = 0;
    };

    const draw = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, TIMING.MAX_FRAME_DELTA_SEC);
      lastTime = now;

      const {
        currentBase: base,
        activeActionTag: actionTag,
        phase: engPhase,
        deploymentPattern: pattern,
      } = stateRef.current;
      const sim = simRef.current;

      const w = canvas.width;
      const h = canvas.height;

      if (base && base.id !== sim.lastBaseId) {
        sim.lastBaseId = base.id;
        sim.troops = [];
        sim.floats = [];
        sim.rings = [];
        sim.battleProgress = 0;
      }

      if (actionTag === 'DEPLOY_ARMY' && sim.lastActionTag !== 'DEPLOY_ARMY' && base) {
        spawnTroops(base, pattern);
      }
      sim.lastActionTag = actionTag;

      ctx.fillStyle = '#0e1712';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = '#122119';
      ctx.fillRect(
        GEOMETRY.GRID_LEFT,
        GEOMETRY.GRID_TOP,
        GEOMETRY.GRID_WIDTH,
        GEOMETRY.GRID_HEIGHT
      );

      ctx.strokeStyle = 'rgba(52, 211, 153, 0.08)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx <= GEOMETRY.GRID_DIVISIONS; gx++) {
        const px =
          GEOMETRY.GRID_LEFT + (gx / GEOMETRY.GRID_DIVISIONS) * GEOMETRY.GRID_WIDTH;
        ctx.beginPath();
        ctx.moveTo(px, GEOMETRY.GRID_TOP);
        ctx.lineTo(px, GEOMETRY.GRID_TOP + GEOMETRY.GRID_HEIGHT);
        ctx.stroke();
      }
      for (let gy = 0; gy <= GEOMETRY.GRID_DIVISIONS; gy++) {
        const py =
          GEOMETRY.GRID_TOP + (gy / GEOMETRY.GRID_DIVISIONS) * GEOMETRY.GRID_HEIGHT;
        ctx.beginPath();
        ctx.moveTo(GEOMETRY.GRID_LEFT, py);
        ctx.lineTo(GEOMETRY.GRID_LEFT + GEOMETRY.GRID_WIDTH, py);
        ctx.stroke();
      }

      ctx.strokeStyle = 'rgba(245, 158, 11, 0.25)';
      ctx.setLineDash([5, 5]);
      ctx.strokeRect(
        GEOMETRY.GRID_LEFT - 14,
        GEOMETRY.GRID_TOP - 10,
        GEOMETRY.GRID_WIDTH + 28,
        GEOMETRY.GRID_HEIGHT + 20
      );
      ctx.setLineDash([]);

      if (base) {
        const isDeploying = actionTag === 'DEPLOY_ARMY';
        if (isDeploying && engPhase === 'RUNNING') {
          sim.battleProgress = Math.min(1, sim.battleProgress + dt * 0.72);
        }

        for (const b of base.buildings) {
          if (b.type !== 'wall') continue;
          const bx =
            GEOMETRY.GRID_LEFT + (b.gx / GEOMETRY.GRID_DIVISIONS) * GEOMETRY.GRID_WIDTH;
          const by =
            GEOMETRY.GRID_TOP + (b.gy / GEOMETRY.GRID_DIVISIONS) * GEOMETRY.GRID_HEIGHT;
          ctx.fillStyle = '#3f3f46';
          ctx.fillRect(bx - 5, by - 5, 10, 10);
          ctx.strokeStyle = '#71717a';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx - 5, by - 5, 10, 10);
        }

        for (const b of base.buildings) {
          if (b.type === 'wall') continue;
          const bx =
            GEOMETRY.GRID_LEFT + (b.gx / GEOMETRY.GRID_DIVISIONS) * GEOMETRY.GRID_WIDTH;
          const by =
            GEOMETRY.GRID_TOP + (b.gy / GEOMETRY.GRID_DIVISIONS) * GEOMETRY.GRID_HEIGHT;

          const damageRatio = isDeploying
            ? b.type === 'elixir_collector' || b.type === 'gold_storage'
              ? Math.min(1, sim.battleProgress * 1.25)
              : Math.min(0.85, sim.battleProgress * 0.9)
            : 0;
          const isRuined = damageRatio >= 0.95;

          if (b.type === 'townhall') {
            ctx.fillStyle = isRuined ? '#451a03' : '#b45309';
            ctx.fillRect(bx - 16, by - 14, 32, 28);
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 2;
            ctx.strokeRect(bx - 16, by - 14, 32, 28);
            ctx.fillStyle = '#fef3c7';
            ctx.font = 'bold 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`TH${base.thLevel}`, bx, by + 4);
          } else if (b.type === 'gold_storage') {
            ctx.fillStyle = isRuined ? '#27272a' : '#ca8a04';
            ctx.beginPath();
            ctx.arc(bx, by, 11, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#fde047';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = '#09090b';
            ctx.font = 'bold 9px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('G', bx, by + 3);
          } else if (b.type === 'elixir_collector') {
            ctx.fillStyle = isRuined ? '#27272a' : base.isDead ? '#a21caf' : '#7e22ce';
            ctx.beginPath();
            ctx.arc(bx, by, 10, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = base.isDead ? '#f0abfc' : '#c084fc';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = '#fdf4ff';
            ctx.font = 'bold 9px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('E', bx, by + 3);
          } else {
            ctx.fillStyle = base.isDead ? '#27272a' : '#334155';
            ctx.fillRect(bx - 9, by - 9, 18, 18);
            ctx.strokeStyle = base.isDead ? '#52525b' : '#f43f5e';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(bx - 9, by - 9, 18, 18);
            ctx.fillStyle = '#e4e4e7';
            ctx.font = 'bold 8px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(
              b.type === 'mortar' ? 'M' : b.type === 'archer_tower' ? 'AT' : 'C',
              bx,
              by + 3
            );
          }

          if (damageRatio > 0 && !isRuined) {
            const hpPct = Math.max(0.08, 1 - damageRatio);
            ctx.fillStyle = '#18181b';
            ctx.fillRect(bx - 12, by - 19, 24, 3);
            ctx.fillStyle = hpPct > 0.4 ? '#10b981' : '#f43f5e';
            ctx.fillRect(bx - 12, by - 19, 24 * hpPct, 3);
          }
        }

        if (isDeploying) {
          for (const ring of sim.rings) {
            if (engPhase === 'RUNNING') {
              ring.radius = Math.min(58, ring.radius + dt * 28);
            }
            ctx.beginPath();
            ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
            ctx.fillStyle = ring.color;
            ctx.fill();
            ctx.strokeStyle = 'rgba(216, 180, 254, 0.6)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }

        if (isDeploying || sim.troops.length > 0) {
          for (const troop of sim.troops) {
            if (engPhase === 'RUNNING' && isDeploying) {
              const dx = troop.targetX - troop.x;
              const dy = troop.targetY - troop.y;
              const dist = Math.hypot(dx, dy);
              if (dist > 6) {
                const speed =
                  troop.kind === 'giant'
                    ? SIMULATION.GIANT_SPEED_PX
                    : SIMULATION.INFANTRY_SPEED_PX;
                troop.x += (dx / dist) * speed * dt;
                troop.y += (dy / dist) * speed * dt;
              } else if (
                Math.random() < dt * 1.4 &&
                sim.floats.length < SIMULATION.MAX_FLOATING_LOOT_LABELS
              ) {
                sim.floats.push({
                  x: troop.x + (Math.random() - 0.5) * 14,
                  y: troop.y - 8,
                  text: Math.random() > 0.5 ? '+42k Gold' : '+46k Elixir',
                  color: Math.random() > 0.5 ? '#facc15' : '#e879f9',
                  life: 1.0,
                });
              }
            }

            ctx.beginPath();
            const r = troop.kind === 'giant' ? 5.5 : 3.8;
            ctx.arc(troop.x, troop.y, r, 0, Math.PI * 2);
            ctx.fillStyle =
              troop.kind === 'giant'
                ? '#fb923c'
                : troop.kind === 'archer'
                ? '#f472b6'
                : '#facc15';
            ctx.fill();
            ctx.strokeStyle = '#09090b';
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }

        for (let i = sim.floats.length - 1; i >= 0; i--) {
          const f = sim.floats[i];
          f.y -= dt * 24;
          f.life -= dt * 0.9;
          if (f.life <= 0) {
            sim.floats.splice(i, 1);
            continue;
          }
          ctx.globalAlpha = Math.max(0, f.life);
          ctx.fillStyle = f.color;
          ctx.font = 'bold 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText(f.text, f.x, f.y);
          ctx.globalAlpha = 1;
        }
      } else {
        ctx.fillStyle = 'rgba(244, 244, 245, 0.72)';
        ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Home Village Ready — Start Workflow to Scout Targets', w / 2, h / 2);
      }

      if (
        (actionTag === 'SEARCH_MATCH' || actionTag === 'EVALUATE_BASE') &&
        engPhase === 'RUNNING'
      ) {
        sim.scanY = (sim.scanY + dt * SIMULATION.SCANLINE_SPEED_PX) % h;
        const grad = ctx.createLinearGradient(0, sim.scanY - 24, 0, sim.scanY + 4);
        grad.addColorStop(0, 'rgba(16, 185, 129, 0)');
        grad.addColorStop(1, 'rgba(16, 185, 129, 0.28)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, sim.scanY - 24, w, 28);

        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, sim.scanY);
        ctx.lineTo(w, sim.scanY);
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(9, 9, 11, 0.78)';
      ctx.fillRect(10, 10, 198, 22);
      ctx.strokeStyle = 'rgba(63, 63, 70, 0.8)';
      ctx.lineWidth = 1;
      ctx.strokeRect(10, 10, 198, 22);
      ctx.fillStyle = '#e4e4e7';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      const stageLabel =
        actionTag === 'SEARCH_MATCH'
          ? 'SCOUTING MATCHMAKING...'
          : actionTag === 'EVALUATE_BASE'
          ? 'EVALUATING LOOT PREDICATE'
          : actionTag === 'DEPLOY_ARMY'
          ? `DEPLOYING: ${pattern}`
          : actionTag === 'RETURN_DUMP_WALLS'
          ? 'HOME: WALL UPGRADE DUMP'
          : 'VILLAGE SIMULATION VIEW';
      ctx.fillText(stageLabel, 18, 24);

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const canvasSummary = currentBase
    ? `Target village ${currentBase.villageName}, Town Hall ${currentBase.thLevel}, ${
        currentBase.isDead ? 'Dead Base' : 'Active Base'
      }, ${formatCompact(currentBase.gold)} Gold, ${formatCompact(
        currentBase.elixir
      )} Elixir, ${currentBase.trophyOffer} trophies.`
    : 'Home village simulation ready.';

  return (
    <section
      aria-label="Live Battle Testbed"
      className="flex flex-col border-b border-zinc-800 bg-zinc-950"
    >
      {/* Live HUD Counters */}
      <div
        className="grid grid-cols-5 divide-x divide-zinc-800 border-b border-zinc-800 bg-zinc-900/50"
        aria-label="Village resource counters"
      >
        <div className="px-3 py-2">
          <div className="flex items-center gap-1 text-[11px] text-zinc-400">
            <Coins className="h-3 w-3 text-amber-400" aria-hidden="true" />
            <span>Gold</span>
          </div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-amber-300 tabular-nums">
            {formatCompact(resources.gold)}
          </div>
        </div>

        <div className="px-3 py-2">
          <div className="flex items-center gap-1 text-[11px] text-zinc-400">
            <Droplets className="h-3 w-3 text-fuchsia-400" aria-hidden="true" />
            <span>Elixir</span>
          </div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-fuchsia-300 tabular-nums">
            {formatCompact(resources.elixir)}
          </div>
        </div>

        <div className="px-3 py-2">
          <div className="flex items-center gap-1 text-[11px] text-zinc-400">
            <Gem className="h-3 w-3 text-emerald-400" aria-hidden="true" />
            <span>Gems</span>
            {zeroGemLock && (
              <Lock className="h-2.5 w-2.5 text-emerald-400 ml-0.5" aria-label="Locked" />
            )}
          </div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-emerald-300 tabular-nums">
            {resources.gems.toLocaleString()}
          </div>
        </div>

        <div className="px-3 py-2">
          <div className="flex items-center gap-1 text-[11px] text-zinc-400">
            <Trophy className="h-3 w-3 text-yellow-400" aria-hidden="true" />
            <span>Trophies</span>
          </div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-zinc-100 tabular-nums">
            {resources.trophies}
          </div>
        </div>

        <div className="px-3 py-2">
          <div className="flex items-center gap-1 text-[11px] text-zinc-400">
            <Swords className="h-3 w-3 text-sky-400" aria-hidden="true" />
            <span>Army</span>
          </div>
          <div className="mt-0.5 font-mono text-xs font-semibold text-sky-300 tabular-nums">
            {resources.armyReadiness}%
          </div>
        </div>
      </div>

      {/* Simulated Village Canvas + Blocking Chaos Modal */}
      <div className="relative bg-zinc-950 p-3">
        <p id="battle-canvas-summary" className="sr-only">
          {canvasSummary}
        </p>
        <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
          <canvas
            ref={canvasRef}
            width={GEOMETRY.BATTLE_CANVAS_WIDTH}
            height={GEOMETRY.BATTLE_CANVAS_HEIGHT}
            role="img"
            aria-label="Simulated Clash of Clans Village Battle Canvas"
            aria-describedby="battle-canvas-summary"
            className="block w-full h-auto aspect-[540/310]"
          />

          {phase === 'CONNECTION_LOST' && (
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="connection-lost-title"
              aria-describedby="connection-lost-desc"
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  onDismissConnectionLost();
                }
              }}
              className="absolute inset-0 z-20 flex items-center justify-center bg-zinc-950/85 p-4"
            >
              <div className="w-full max-w-sm rounded-xl border border-amber-500/50 bg-zinc-900 p-4 text-center shadow-2xl">
                <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-full border border-amber-500/40 bg-amber-500/15 text-amber-400">
                  <WifiOff className="h-5 w-5" aria-hidden="true" />
                </div>
                <h3
                  id="connection-lost-title"
                  className="text-sm font-bold text-zinc-100"
                >
                  Connection Lost
                </h3>
                <p
                  id="connection-lost-desc"
                  className="mt-1 text-xs text-zinc-300 leading-relaxed"
                >
                  Client and server are out of sync. Automation paused safely with current step checkpoint intact.
                </p>
                <div className="mt-3 flex flex-col items-center gap-2">
                  <button
                    ref={reconnectBtnRef}
                    type="button"
                    onClick={onDismissConnectionLost}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reconnect &amp; Resume</span>
                  </button>
                  {reconnectCountdownSec !== null && (
                    <span
                      aria-live="polite"
                      className="font-mono text-[11px] text-amber-300 tabular-nums"
                    >
                      Auto-recovery handshake in {reconnectCountdownSec}s...
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/50 px-3 py-2 text-xs">
          {currentBase ? (
            <>
              <div className="flex items-center gap-2 text-zinc-200 font-medium">
                <Shield className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                <span>{currentBase.villageName}</span>
                <span className="text-zinc-500" aria-hidden="true">·</span>
                <span className="font-mono text-zinc-400">TH{currentBase.thLevel}</span>
                <span className="text-zinc-500" aria-hidden="true">·</span>
                <span className={currentBase.isDead ? 'text-emerald-400 font-semibold' : 'text-amber-400'}>
                  {currentBase.isDead ? 'Dead Base' : 'Active Base'}
                </span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                <span className="text-amber-300">G: {formatCompact(currentBase.gold)}</span>
                <span className="text-fuchsia-300">E: {formatCompact(currentBase.elixir)}</span>
                <span className="text-zinc-300">+{currentBase.trophyOffer} Trophies</span>
              </div>
            </>
          ) : (
            <span className="text-zinc-500">
              No enemy base scouted yet. Run or step workflow to inspect targets.
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
