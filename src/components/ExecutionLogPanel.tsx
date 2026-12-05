import { useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  FileJson,
  PauseCircle,
  RotateCcw,
  ShieldAlert,
  SkipForward,
} from 'lucide-react';
import { RaidLogEntry, RaidLogStatus } from '../types/workflow';

interface ExecutionLogPanelProps {
  logs: RaidLogEntry[];
  onSelectLogEntry: (entry: RaidLogEntry) => void;
}

function formatLoot(n: number): string {
  if (n === 0) return '0';
  if (n >= 1000) return `+${Math.round(n / 1000)}k`;
  return `+${n}`;
}

function getStatusDisplay(status: RaidLogStatus) {
  switch (status) {
    case 'SUCCESS':
      return {
        label: 'Done',
        className: 'text-emerald-400',
        Icon: CheckCircle2,
      };
    case 'RECOVERED':
      return {
        label: 'Recovered',
        className: 'text-amber-300',
        Icon: RotateCcw,
      };
    case 'SKIPPED':
      return {
        label: 'Skipped',
        className: 'text-zinc-400',
        Icon: SkipForward,
      };
    case 'SAFETY_BLOCKED':
    case 'HALTED':
      return {
        label: status === 'SAFETY_BLOCKED' ? 'Blocked' : 'Halted',
        className: 'text-rose-400',
        Icon: ShieldAlert,
      };
    case 'INTERRUPTED':
      return {
        label: 'Paused',
        className: 'text-amber-400',
        Icon: PauseCircle,
      };
  }
}

export function ExecutionLogPanel({ logs, onSelectLogEntry }: ExecutionLogPanelProps) {
  const [filter, setFilter] = useState<'ALL' | 'RAIDS' | 'CHAOS_SAFETY'>('ALL');

  const filteredLogs = logs.filter((entry) => {
    if (filter === 'RAIDS') {
      return entry.gold_gained > 0 || entry.elixir_gained > 0 || entry.status === 'SKIPPED';
    }
    if (filter === 'CHAOS_SAFETY') {
      return (
        entry.status === 'SAFETY_BLOCKED' ||
        entry.status === 'RECOVERED' ||
        entry.status === 'INTERRUPTED' ||
        entry.status === 'HALTED'
      );
    }
    return true;
  });

  return (
    <section
      aria-label="Raid-by-Raid Execution Log"
      className="flex flex-1 flex-col bg-zinc-950 min-h-[260px]"
    >
      {/* Log Header & Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-2.5 bg-zinc-900/40">
        <div className="flex items-center gap-2">
          <FileJson className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-zinc-100">Execution Log</h2>
          <span className="text-xs text-zinc-500 tabular-nums">
            ({logs.length} events)
          </span>
        </div>

        <div
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5"
          role="tablist"
          aria-label="Filter execution logs"
        >
          {(
            [
              { id: 'ALL', label: 'All' },
              { id: 'RAIDS', label: 'Raids' },
              { id: 'CHAOS_SAFETY', label: 'Recovery & Safety' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              id={`log-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              aria-controls="execution-log-panel"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                filter === tab.id
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Log Table */}
      <div
        id="execution-log-panel"
        role="tabpanel"
        aria-labelledby={`log-tab-${filter}`}
        className="flex-1 overflow-y-auto max-h-[340px]"
      >
        {filteredLogs.length === 0 ? (
          <div className="flex h-40 flex-col items-center justify-center px-4 text-center">
            <p className="text-xs font-medium text-zinc-400">
              No execution checkpoints recorded yet.
            </p>
            <p className="mt-1 text-[11px] text-zinc-500">
              Click &ldquo;Run Workflow&rdquo; or &ldquo;Step&rdquo; to trace live raids and inspect JSON state snapshots.
            </p>
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-900/95 text-[11px] font-medium text-zinc-400">
              <tr>
                <th scope="col" className="px-3 py-2">Raid</th>
                <th scope="col" className="px-3 py-2">Step / Event</th>
                <th scope="col" className="px-3 py-2 text-right">Loot</th>
                <th scope="col" className="px-3 py-2 text-right">Trophies</th>
                <th scope="col" className="px-3 py-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {filteredLogs.map((entry) => {
                const { label, className, Icon } = getStatusDisplay(entry.status);
                const lootStr =
                  entry.gold_gained > 0 || entry.elixir_gained > 0
                    ? `${formatLoot(entry.gold_gained)} G / ${formatLoot(entry.elixir_gained)} E`
                    : '—';
                const trophyStr =
                  entry.trophy_delta > 0
                    ? `+${entry.trophy_delta}`
                    : entry.trophy_delta < 0
                    ? `${entry.trophy_delta}`
                    : '—';

                return (
                  <tr
                    key={entry.id}
                    onClick={() => onSelectLogEntry(entry)}
                    className="group cursor-pointer transition-colors hover:bg-zinc-900/80"
                  >
                    <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-300 tabular-nums whitespace-nowrap">
                      #{entry.raid_index}
                    </td>
                    <td className="px-3 py-2.5 min-w-0">
                      <div className="font-medium text-zinc-200 truncate max-w-[180px]">
                        {entry.node_title}
                      </div>
                      <div className="text-[11px] text-zinc-500 truncate max-w-[180px]">
                        {entry.message}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[11px] text-amber-300 tabular-nums whitespace-nowrap">
                      {lootStr}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[11px] text-zinc-300 tabular-nums whitespace-nowrap">
                      {trophyStr}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectLogEntry(entry);
                        }}
                        aria-label={`Inspect Raid ${entry.raid_index}, ${entry.node_title}, status ${label}`}
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer ${className}`}
                      >
                        <Icon className="h-3 w-3" aria-hidden="true" />
                        <span>{label}</span>
                        <ChevronRight
                          className="h-3 w-3 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300"
                          aria-hidden="true"
                        />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
