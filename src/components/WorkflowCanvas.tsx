import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  GitBranch,
  Loader2,
  PauseCircle,
  PlayCircle,
  Repeat,
  RotateCw,
  ShieldX,
  Zap,
} from 'lucide-react';
import { GEOMETRY } from '../config/constants';
import {
  EnginePhase,
  NodeKind,
  NodeRuntimeState,
  WorkflowEdge,
  WorkflowNode,
  WorkflowTemplate,
} from '../types/workflow';

export const NODE_WIDTH = GEOMETRY.WORKFLOW_NODE_WIDTH;
export const NODE_HEIGHT = GEOMETRY.WORKFLOW_NODE_HEIGHT;

interface WorkflowCanvasProps {
  templates: WorkflowTemplate[];
  activeTemplateId: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  activeNodeId: string;
  selectedNodeId: string;
  nodeStates: Record<string, NodeRuntimeState>;
  phase: EnginePhase;
  recoveryBanner: string | null;
  onSelectTemplate: (templateId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onMoveNode: (nodeId: string, x: number, y: number) => void;
  onResetLayout: () => void;
}

function getKindIcon(kind: NodeKind) {
  switch (kind) {
    case 'trigger':
      return PlayCircle;
    case 'condition':
      return GitBranch;
    case 'loop':
      return Repeat;
    default:
      return Zap;
  }
}

function getKindLabel(kind: NodeKind): string {
  switch (kind) {
    case 'trigger':
      return 'Trigger';
    case 'condition':
      return 'Condition';
    case 'loop':
      return 'Loop';
    default:
      return 'Action';
  }
}

function getPhaseDisplay(phase: EnginePhase): {
  label: string;
  className: string;
} {
  switch (phase) {
    case 'RUNNING':
      return { label: 'Running', className: 'text-emerald-400' };
    case 'PAUSED':
      return { label: 'Paused', className: 'text-amber-400' };
    case 'CRASH_RECOVERING':
      return { label: 'Recovering State', className: 'text-amber-300' };
    case 'CONNECTION_LOST':
      return { label: 'Connection Lost · Paused', className: 'text-amber-400' };
    case 'GUARDRAIL_HALTED':
      return { label: 'Halted by Guardrail', className: 'text-rose-400' };
    case 'COMPLETED':
      return { label: 'Cycle Completed', className: 'text-emerald-400' };
    default:
      return { label: 'Ready', className: 'text-zinc-400' };
  }
}

function getStateBorderClasses(state: NodeRuntimeState, isSelected: boolean): string {
  const selectedRing = isSelected ? ' ring-1 ring-zinc-300/70' : '';
  switch (state) {
    case 'running':
      return 'border-emerald-400 bg-zinc-900/95 shadow-[0_0_24px_rgba(16,185,129,0.28)] ring-2 ring-emerald-500/60';
    case 'done':
      return `border-emerald-500/50 bg-zinc-900/90${selectedRing}`;
    case 'paused':
    case 'recovering':
      return 'border-amber-400 bg-zinc-900/95 shadow-[0_0_22px_rgba(245,158,11,0.25)] ring-2 ring-amber-400/60';
    case 'blocked':
      return 'border-rose-500 bg-zinc-900/95 shadow-[0_0_22px_rgba(244,63,94,0.28)] ring-2 ring-rose-500/60';
    default:
      return `border-zinc-800 bg-zinc-900/85 hover:border-zinc-700${selectedRing}`;
  }
}

function buildEdgeGeometry(edge: WorkflowEdge, fromNode: WorkflowNode, toNode: WorkflowNode) {
  const fx = fromNode.x;
  const fy = fromNode.y;
  const tx = toNode.x;
  const ty = toNode.y;

  if (edge.branch === 'no') {
    const startX = fx + NODE_WIDTH / 2;
    const startY = fy;
    const endX = tx + NODE_WIDTH / 2;
    const endY = ty;
    const arcY = Math.min(startY, endY) - 44;
    const d = `M ${startX} ${startY} C ${startX} ${arcY}, ${endX} ${arcY}, ${endX} ${endY}`;
    const labelX = (startX + endX) / 2;
    const labelY = arcY + 12;
    return { d, labelX, labelY };
  }

  if (edge.branch === 'yes') {
    const startX = fx + NODE_WIDTH / 2;
    const startY = fy + NODE_HEIGHT;
    const endX = tx + NODE_WIDTH / 2;
    const endY = ty;
    const midY = (startY + endY) / 2;
    const d = `M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`;
    const labelX = (startX + endX) / 2 + 54;
    const labelY = midY;
    return { d, labelX, labelY };
  }

  if (edge.from === 'node-loop-repeat' && edge.to === 'node-trigger-army') {
    const startX = fx + NODE_WIDTH / 2;
    const startY = fy;
    const endX = tx + NODE_WIDTH / 2;
    const endY = ty + NODE_HEIGHT;
    const midY = (startY + endY) / 2;
    const d = `M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`;
    const labelX = (startX + endX) / 2 + 52;
    const labelY = midY;
    return { d, labelX, labelY };
  }

  if (tx >= fx) {
    const startX = fx + NODE_WIDTH;
    const startY = fy + NODE_HEIGHT / 2;
    const endX = tx;
    const endY = ty + NODE_HEIGHT / 2;
    const dx = Math.max(40, Math.abs(endX - startX) * 0.5);
    const d = `M ${startX} ${startY} C ${startX + dx} ${startY}, ${endX - dx} ${endY}, ${endX} ${endY}`;
    return { d, labelX: (startX + endX) / 2, labelY: (startY + endY) / 2 - 10 };
  }

  const startX = fx;
  const startY = fy + NODE_HEIGHT / 2;
  const endX = tx + NODE_WIDTH;
  const endY = ty + NODE_HEIGHT / 2;
  const dx = Math.max(40, Math.abs(startX - endX) * 0.5);
  const d = `M ${startX} ${startY} C ${startX - dx} ${startY}, ${endX + dx} ${endY}, ${endX} ${endY}`;
  return { d, labelX: (startX + endX) / 2, labelY: (startY + endY) / 2 - 10 };
}

/**
 * Interactive, WCAG 2.1 AA accessible n8n-style workflow graph builder with
 * pointer and arrow-key node positioning plus real-time SVG Bezier edge routing.
 */
export function WorkflowCanvas({
  templates,
  activeTemplateId,
  nodes,
  edges,
  activeNodeId,
  selectedNodeId,
  nodeStates,
  phase,
  recoveryBanner,
  onSelectTemplate,
  onSelectNode,
  onMoveNode,
  onResetLayout,
}: WorkflowCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<{
    nodeId: string;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  const phaseMeta = getPhaseDisplay(phase);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, node: WorkflowNode) => {
    if (e.button !== 0) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging({
      nodeId: node.id,
      offsetX: e.clientX - rect.left - node.x,
      offsetY: e.clientY - rect.top - node.y,
    });
    onSelectNode(node.id);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const nextX = Math.max(
      GEOMETRY.WORKFLOW_MIN_X,
      Math.min(
        rect.width - NODE_WIDTH - GEOMETRY.WORKFLOW_MIN_X,
        e.clientX - rect.left - dragging.offsetX
      )
    );
    const nextY = Math.max(
      GEOMETRY.WORKFLOW_MIN_Y,
      Math.min(
        rect.height - NODE_HEIGHT - GEOMETRY.WORKFLOW_MIN_Y,
        e.clientY - rect.top - dragging.offsetY
      )
    );
    onMoveNode(dragging.nodeId, Math.round(nextX), Math.round(nextY));
  };

  const handlePointerUp = () => {
    setDragging(null);
  };

  const handleNodeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, node: WorkflowNode) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelectNode(node.id);
      return;
    }
    const step = e.shiftKey
      ? GEOMETRY.WORKFLOW_KEY_SHIFT_STEP_PX
      : GEOMETRY.WORKFLOW_KEY_STEP_PX;
    const maxW =
      (containerRef.current?.clientWidth ?? GEOMETRY.WORKFLOW_CANVAS_MIN_WIDTH) -
      NODE_WIDTH -
      GEOMETRY.WORKFLOW_MIN_X;

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onMoveNode(node.id, Math.min(maxW, node.x + step), node.y);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onMoveNode(node.id, Math.max(GEOMETRY.WORKFLOW_MIN_X, node.x - step), node.y);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onMoveNode(node.id, node.x, Math.min(GEOMETRY.WORKFLOW_MAX_Y, node.y + step));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      onMoveNode(node.id, node.x, Math.max(GEOMETRY.WORKFLOW_MIN_Y, node.y - step));
    }
  };

  return (
    <section
      aria-label="Visual Workflow Builder"
      aria-describedby="workflow-canvas-instructions"
      className="flex flex-col border-b border-zinc-800 bg-zinc-950"
    >
      <p id="workflow-canvas-instructions" className="sr-only">
        Interactive workflow graph. Use Tab to focus nodes, Enter or Space to inspect a node, and Arrow keys to reposition the focused node. Hold Shift with Arrow keys for larger movement.
      </p>

      {/* Workflow Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/90 px-4 py-2.5 bg-zinc-900/40">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-zinc-400 mr-1">Template</span>
          <div
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5"
            role="tablist"
            aria-label="Starter workflow templates"
          >
            {templates.map((tpl) => {
              const active = tpl.id === activeTemplateId;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSelectTemplate(tpl.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    active
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tpl.name}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div
            className={`text-xs font-semibold tabular-nums ${phaseMeta.className}`}
            aria-live="polite"
          >
            Engine: {phaseMeta.label}
          </div>
          <button
            type="button"
            onClick={onResetLayout}
            aria-label="Snap workflow nodes back to default grid coordinates"
            className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-200 hover:border-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer whitespace-nowrap"
          >
            <RotateCw className="h-3 w-3" aria-hidden="true" />
            <span>Snap Grid</span>
          </button>
        </div>
      </div>

      {/* Recovery Notice Banner */}
      {recoveryBanner && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200"
        >
          <span>{recoveryBanner}</span>
        </div>
      )}

      {/* Draggable Node-Graph Canvas */}
      <div className="overflow-x-auto">
        <div
          ref={containerRef}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          style={{
            height: `${GEOMETRY.WORKFLOW_CANVAS_HEIGHT}px`,
            minWidth: `${GEOMETRY.WORKFLOW_CANVAS_MIN_WIDTH}px`,
          }}
          className="workflow-grid-bg relative w-full select-none overflow-hidden"
        >
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="arrow-default"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#52525b" />
              </marker>
              <marker
                id="arrow-emerald"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#34d399" />
              </marker>
              <marker
                id="arrow-amber"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#fbbf24" />
              </marker>
            </defs>

            {edges.map((edge) => {
              const fromNode = nodes.find((n) => n.id === edge.from);
              const toNode = nodes.find((n) => n.id === edge.to);
              if (!fromNode || !toNode) return null;

              const { d, labelX, labelY } = buildEdgeGeometry(edge, fromNode, toNode);
              const isEdgeActive =
                phase === 'RUNNING' &&
                (edge.from === activeNodeId || edge.to === activeNodeId);

              let stroke = '#3f3f46';
              let marker = 'url(#arrow-default)';
              if (isEdgeActive) {
                stroke = edge.branch === 'no' ? '#fbbf24' : '#34d399';
                marker = edge.branch === 'no' ? 'url(#arrow-amber)' : 'url(#arrow-emerald)';
              } else if (edge.branch === 'yes') {
                stroke = '#059669';
                marker = 'url(#arrow-emerald)';
              } else if (edge.branch === 'no') {
                stroke = '#b45309';
                marker = 'url(#arrow-amber)';
              }

              return (
                <g key={edge.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isEdgeActive ? 2.5 : 1.75}
                    markerEnd={marker}
                    className={isEdgeActive ? 'edge-flow-active' : ''}
                  />
                  {edge.label && (
                    <g transform={`translate(${labelX}, ${labelY})`}>
                      <rect
                        x={-72}
                        y={-10}
                        width={144}
                        height={20}
                        rx={4}
                        fill="#09090b"
                        stroke={edge.branch === 'no' ? '#b45309' : '#059669'}
                        strokeWidth={1}
                      />
                      <text
                        x={0}
                        y={4}
                        textAnchor="middle"
                        fill={edge.branch === 'no' ? '#fcd34d' : '#6ee7b7'}
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {edge.label}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>

          {nodes.map((node, index) => {
            const state = nodeStates[node.id] ?? 'idle';
            const isSelected = node.id === selectedNodeId;
            const KindIcon = getKindIcon(node.kind);

            return (
              <div
                key={node.id}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-describedby="workflow-canvas-instructions"
                aria-label={`Step ${index + 1}, ${getKindLabel(node.kind)}: ${node.title}. Status: ${state}.`}
                onPointerDown={(e) => handlePointerDown(e, node)}
                onKeyDown={(e) => handleNodeKeyDown(e, node)}
                style={{
                  transform: `translate3d(${node.x}px, ${node.y}px, 0)`,
                  width: `${NODE_WIDTH}px`,
                  height: `${NODE_HEIGHT}px`,
                }}
                className={`absolute top-0 left-0 flex flex-col justify-between rounded-xl border p-3 transition-shadow duration-150 cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 ${getStateBorderClasses(
                  state,
                  isSelected
                )}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <KindIcon
                      className={`h-3.5 w-3.5 shrink-0 ${
                        node.kind === 'condition'
                          ? 'text-amber-400'
                          : node.kind === 'trigger'
                          ? 'text-emerald-400'
                          : node.kind === 'loop'
                          ? 'text-sky-400'
                          : 'text-zinc-300'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="text-[11px] font-medium text-zinc-400 truncate">
                      {getKindLabel(node.kind)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 text-[11px] font-medium shrink-0">
                    {state === 'running' && (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        <span>Active</span>
                      </span>
                    )}
                    {state === 'done' && (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        <span>Done</span>
                      </span>
                    )}
                    {(state === 'paused' || state === 'recovering') && (
                      <span className="inline-flex items-center gap-1 text-amber-400">
                        <PauseCircle className="h-3 w-3" aria-hidden="true" />
                        <span>{state === 'recovering' ? 'Recover' : 'Paused'}</span>
                      </span>
                    )}
                    {state === 'blocked' && (
                      <span className="inline-flex items-center gap-1 text-rose-400">
                        <ShieldX className="h-3 w-3" aria-hidden="true" />
                        <span>Blocked</span>
                      </span>
                    )}
                    {state === 'idle' && (
                      <span className="text-zinc-500 font-mono">#{index + 1}</span>
                    )}
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="text-xs font-semibold leading-snug text-zinc-100 line-clamp-2">
                    {node.title}
                  </div>
                  <div className="mt-1 text-[11px] leading-tight text-zinc-400 truncate">
                    {node.subtitle}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
