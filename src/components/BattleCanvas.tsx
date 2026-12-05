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
  vx: number;
  vy: number;
  kind: 'barb' | 'archer' | 'giant';
  targetX: number;
  targetY: number;
  phaseOffset: number;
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
  alpha: number;
}

function formatCompact(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(2)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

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

  // Store latest props in refs so the 60fps canvas loop never tears down on React state updates
  const stateRef = useRef({
    currentBase,
    activeActionTag,
    phase,
    deploymentPattern,
  });
  stateRef.current = { currentBase, activeActionTag, phase, deploymentPattern };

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
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();

    const spawnTroops = (base: EnemyBase, pattern: string) => {
      const troops: SimTroop[] = [];
      const targets = base.buildings.filter((b) => b.type !== 'wall');
      const count = 26;

      for (let i = 0; i < count; i++) {
        const side = i % 4;
        let sx = 40;
        let sy = 40;
        if (pattern === 'GIANT_WIZARD_CORE') {
          // Funnel from bottom-left & bottom-right
          sx = i % 2 === 0 ? 70 + Math.random() * 60 : 410 + Math.random() * 60;
          sy = 270 + Math.random() * 25;
        } else {
          if (side === 0) {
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
        }

        const t =
          targets.length > 0
            ? targets[i % targets.length]
            : { gx: 5, gy: 5 };
        const tx = 60 + (t.gx / 10) * 420;
        const ty = 30 + (t.gy / 10) * 250;

        const kind: SimTroop['kind'] =
          i % 6 === 0 ? 'giant' : i % 2 === 0 ? 'archer' : 'barb';

        troops.push({
          x: sx,
          y: sy,
          vx: 0,
          vy: 0,
          kind,
          targetX: tx,
          targetY: ty,
          phaseOffset: Math.random() * Math.PI * 2,
        });
      }

      simRef.current.troops = troops;
      simRef.current.rings = [
        { x: 270, y: 155, radius: 18, color: 'rgba(168, 85, 247, 0.45)', alpha: 0.9 },
        { x: 180, y: 120, radius: 14, color: 'rgba(250, 204, 21, 0.35)', alpha: 0.8 },
      ];
      simRef.current.floats = [];
      simRef.current.battleProgress = 0;
    };

    const draw = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const { currentBase: base, activeActionTag: actionTag, phase: engPhase, deploymentPattern: pattern } =
        stateRef.current;
      const sim = simRef.current;

      const w = canvas.width;
      const h = canvas.height;

      // Reset simulation entities on new base or deploy trigger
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

      // Background turf (tactical muted moss/slate grass)
      ctx.fillStyle = '#0e1712';
      ctx.fillRect(0, 0, w, h);

      // Subtle tactical village grid
      const gridLeft = 56;
      const gridTop = 26;
      const gridW = 428;
      const gridH = 258;

      ctx.fillStyle = '#122119';
      ctx.fillRect(gridLeft, gridTop, gridW, gridH);

      ctx.strokeStyle = 'rgba(52, 211, 153, 0.08)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx <= 10; gx++) {
        const px = gridLeft + (gx / 10) * gridW;
        ctx.beginPath();
        ctx.moveTo(px, gridTop);
        ctx.lineTo(px, gridTop + gridH);
        ctx.stroke();
      }
      for (let gy = 0; gy <= 10; gy++) {
        const py = gridTop + (gy / 10) * gridH;
        ctx.beginPath();
        ctx.moveTo(gridLeft, py);
        ctx.lineTo(gridLeft + gridW, py);
        ctx.stroke();
      }

      // Perimeter deployment boundary
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.25)';
      ctx.setLineDash([5, 5]);
      ctx.strokeRect(gridLeft - 14, gridTop - 10, gridW + 28, gridH + 20);
      ctx.setLineDash([]);

      if (base) {
        const isDeploying = actionTag === 'DEPLOY_ARMY';
        if (isDeploying && engPhase === 'RUNNING') {
          sim.battleProgress = Math.min(1, sim.battleProgress + dt * 0.72);
        }

        // Draw walls first
        for (const b of base.buildings) {
          if (b.type !== 'wall') continue;
          const bx = gridLeft + (b.gx / 10) * gridW;
          const by = gridTop + (b.gy / 10) * gridH;
          ctx.fillStyle = '#3f3f46';
          ctx.fillRect(bx - 5, by - 5, 10, 10);
          ctx.strokeStyle = '#71717a';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx - 5, by - 5, 10, 10);
        }

        // Draw structures
        for (const b of base.buildings) {
          if (b.type === 'wall') continue;
          const bx = gridLeft + (b.gx / 10) * gridW;
          const by = gridTop + (b.gy / 10) * gridH;

          // Simulated damage during deployment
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
            // Defenses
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

          // Health bar during attack
          if (damageRatio > 0 && !isRuined) {
            const hpPct = Math.max(0.08, 1 - damageRatio);
            ctx.fillStyle = '#18181b';
            ctx.fillRect(bx - 12, by - 19, 24, 3);
            ctx.fillStyle = hpPct > 0.4 ? '#10b981' : '#f43f5e';
            ctx.fillRect(bx - 12, by - 19, 24 * hpPct, 3);
          }
        }

        // Spell rings during deployment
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

        // Animated troops
        if (isDeploying || sim.troops.length > 0) {
          for (const troop of sim.troops) {
            if (engPhase === 'RUNNING' && isDeploying) {
              const dx = troop.targetX - troop.x;
              const dy = troop.targetY - troop.y;
              const dist = Math.hypot(dx, dy);
              if (dist > 6) {
                const speed = troop.kind === 'giant' ? 42 : 76;
                troop.x += (dx / dist) * speed * dt;
                troop.y += (dy / dist) * speed * dt;
              } else if (Math.random() < dt * 1.4 && sim.floats.length < 14) {
                sim.floats.push({
                  x: troop.x + (Math.random() - 0.5) * 14,
                  y: troop.y - 8,
                  text: Math.random() > 0.5 ? '+42k Gold' : '+46k Elixir',
                  color: Math.random() > 0.5 ? '#facc15' : '#e879f9',
                  life: 1.0,
                });
              }
            }

            // Draw troop dot + ring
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

        // Floating loot popups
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
        // Home village idle preview message
        ctx.fillStyle = 'rgba(244, 244, 245, 0.72)';
        ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Home Village Ready — Start Workflow to Scout Targets', w / 2, h / 2);
      }

      // Scouting Radar Overlay during Match Search or Condition Evaluation
      if ((actionTag === 'SEARCH_MATCH' || actionTag === 'EVALUATE_BASE') && engPhase === 'RUNNING') {
        sim.scanY = (sim.scanY + dt * 190) % h;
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

      // Top-left Canvas Stage Label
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

  return (
    <section
      aria-label="Live Battle Testbed"
      className="flex flex-col border-b border-zinc-800 bg-zinc-950"
    >
      {/* Live HUD Counters */}
      <div className="grid grid-cols-5 divide-x divide-zinc-800 border-b border-zinc-800 bg-zinc-900/50">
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
        <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
          <canvas
            ref={canvasRef}
            width={540}
            height={310}
            aria-label="Simulated Clash of Clans Village Battle Canvas"
            className="block w-full h-auto aspect-[540/310]"
          />

          {/* Blocking "Connection Lost" Anomaly Modal over Canvas */}
          {phase === 'CONNECTION_LOST' && (
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="connection-lost-title"
              aria-describedby="connection-lost-desc"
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
                    type="button"
                    onClick={onDismissConnectionLost}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reconnect &amp; Resume</span>
                  </button>
                  {reconnectCountdownSec !== null && (
                    <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                      Auto-recovery handshake in {reconnectCountdownSec}s...
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Enemy Base Scout Telemetry Bar */}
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
