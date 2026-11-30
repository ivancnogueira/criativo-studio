import React, { useEffect, useLayoutEffect, useState } from "react";
import type { DmFlowNodeType, FlowGraphData } from "@criativo/contracts";
import { LayoutGrid, Minus, Plus, RotateCcw } from "lucide-react";
import { GRAPH_NODE_PALETTE, GRAPH_TRIGGER_NODE_ID } from "./flow-graph-compiler";
import type { VisualGraphNodeDescriptor } from "./InstagramFlowNodeCard";

export function useDismissOnOutsideClick(active: boolean, selector: string, onDismiss: () => void): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDismiss();
    };
    const onMouseDownOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(selector)) onDismiss();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onMouseDownOutside, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onMouseDownOutside, true);
    };
  }, [active, selector, onDismiss]);
}

export interface MeasuredHandleCoords {
  outputs: Map<string, { x: number; y: number }>;
  inputs: Map<string, { x: number; y: number }>;
}

/**
 * Mede em tempo real o centro exato de cada bolinha de saída (`[data-handle-key]`)
 * e entrada (`[data-input-node-id]`) no espaço do grafo, garantindo linhas Bezier pixel-perfect.
 */
export function useCanvasHandleCoords(
  worldRef: React.RefObject<HTMLDivElement | null>,
  zoom: number,
  depSignature: string,
): MeasuredHandleCoords {
  const [coords, setCoords] = useState<MeasuredHandleCoords>(() => ({
    outputs: new Map(),
    inputs: new Map(),
  }));

  useLayoutEffect(() => {
    const world = worldRef.current;
    if (!world || zoom <= 0) return;
    const worldRect = world.getBoundingClientRect();
    const outputs = new Map<string, { x: number; y: number }>();
    const inputs = new Map<string, { x: number; y: number }>();

    world.querySelectorAll<HTMLElement>("[data-handle-key]").forEach((el) => {
      const key = el.dataset.handleKey;
      if (!key) return;
      const r = el.getBoundingClientRect();
      outputs.set(key, {
        x: (r.left + r.width / 2 - worldRect.left) / zoom,
        y: (r.top + r.height / 2 - worldRect.top) / zoom,
      });
    });

    world.querySelectorAll<HTMLElement>("[data-input-node-id]").forEach((el) => {
      const id = el.dataset.inputNodeId;
      if (!id) return;
      const r = el.getBoundingClientRect();
      inputs.set(id, {
        x: (r.left + r.width / 2 - worldRect.left) / zoom,
        y: (r.top + r.height / 2 - worldRect.top) / zoom,
      });
    });

    setCoords({ outputs, inputs });
  }, [worldRef, zoom, depSignature]);

  return coords;
}

export interface DropCreateMenuState {
  sourceNodeId: string;
  handleId: string;
  startX: number;
  startY: number;
  graphX: number;
  graphY: number;
}

export const CanvasToolbarOverlay: React.FC<{
  paletteOpen: boolean;
  isDraggingConnect: boolean;
  onTogglePalette: () => void;
  onAddNode: (type: DmFlowNodeType) => void;
  onAutoOrganize: () => void;
}> = ({ paletteOpen, isDraggingConnect, onTogglePalette, onAddNode, onAutoOrganize }) => (
  <div data-canvas-overlay="1" className="absolute left-4 top-4 z-20 flex flex-wrap items-center gap-2">
    <div className="relative" data-palette-menu="1">
      <button
        type="button"
        onClick={onTogglePalette}
        className="inline-flex items-center gap-1.5 rounded-xl bg-studio-info px-3.5 py-2 text-xs font-semibold text-white shadow hover:opacity-90"
      >
        <Plus className="h-3.5 w-3.5" /> Adicionar Bloco
      </button>
      {paletteOpen && (
        <div className="absolute left-0 top-11 z-30 w-60 rounded-2xl border border-studio-strong bg-studio-frame p-1.5 shadow-2xl">
          {GRAPH_NODE_PALETTE.map((item) => (
            <button
              key={item.type}
              type="button"
              onClick={() => onAddNode(item.type)}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium text-studio-primary hover:bg-studio-control-hover"
            >
              <span>+ {item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>

    <button
      type="button"
      onClick={onAutoOrganize}
      className="inline-flex items-center gap-1.5 rounded-xl border border-studio-strong bg-studio-frame px-3 py-2 text-xs font-medium text-studio-primary shadow-xs hover:bg-studio-control-hover"
    >
      <LayoutGrid className="h-3.5 w-3.5 text-studio-info" /> Auto-organizar
    </button>

    {isDraggingConnect && (
      <span className="rounded-xl border border-studio-info/50 bg-studio-info/15 px-3 py-1.5 text-[11px] font-medium text-studio-info">
        Solte sobre outro bloco para conectar ou no espaço vazio para criar um novo bloco
      </span>
    )}
  </div>
);

export const CanvasZoomOverlay: React.FC<{
  zoom: number;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onReset: () => void;
}> = ({ zoom, onZoomOut, onZoomIn, onReset }) => (
  <div data-canvas-overlay="1" className="absolute bottom-4 left-4 z-20 inline-flex items-center gap-1 rounded-xl border border-studio-strong bg-studio-frame p-1 text-xs shadow">
    <button type="button" onClick={onZoomOut} className="rounded-lg p-1.5 text-studio-secondary hover:bg-studio-control-hover" aria-label="Reduzir zoom">
      <Minus className="h-3.5 w-3.5" />
    </button>
    <span className="w-12 text-center font-mono text-[11px] text-studio-primary">{Math.round(zoom * 100)}%</span>
    <button type="button" onClick={onZoomIn} className="rounded-lg p-1.5 text-studio-secondary hover:bg-studio-control-hover" aria-label="Aumentar zoom">
      <Plus className="h-3.5 w-3.5" />
    </button>
    <button type="button" onClick={onReset} className="rounded-lg p-1.5 text-studio-secondary hover:bg-studio-control-hover" title="Centralizar visão">
      <RotateCcw className="h-3.5 w-3.5" />
    </button>
  </div>
);

export const CanvasEdgesSvgLayer: React.FC<{
  edges: FlowGraphData["edges"];
  posMap: Map<string, { x: number; y: number }>;
  descriptors: VisualGraphNodeDescriptor[];
  handleCoords?: MeasuredHandleCoords;
  nodeWidth: number;
  activeWire: { x1: number; y1: number; x2: number; y2: number; dashed: boolean } | null;
  onDisconnectEdge: (source: string, source_handle: string) => void;
}> = ({ edges, posMap, descriptors, handleCoords, nodeWidth, activeWire, onDisconnectEdge }) => (
  <svg className="pointer-events-none absolute inset-0 overflow-visible" width="4000" height="3000">
    {edges.map((edge) => {
      const sPos = posMap.get(edge.source);
      const tPos = posMap.get(edge.target);
      if (!sPos || !tPos) return null;
      const measuredOut = handleCoords?.outputs.get(`${edge.source}::${edge.source_handle}`);
      const measuredIn = handleCoords?.inputs.get(edge.target);
      const srcDesc = descriptors.find((d) => d.id === edge.source);
      const handleIdx = Math.max(0, srcDesc?.outputs.findIndex((o) => o.handleId === edge.source_handle) ?? 0);
      const x1 = measuredOut ? measuredOut.x : sPos.x + nodeWidth;
      const y1 = measuredOut ? measuredOut.y : sPos.y + 120 + handleIdx * 34;
      const x2 = measuredIn ? measuredIn.x : tPos.x;
      const y2 = measuredIn ? measuredIn.y : tPos.y + 42;
      const dx = Math.max(64, Math.abs(x2 - x1) * 0.45);
      const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2;
      const removable = edge.source !== GRAPH_TRIGGER_NODE_ID;

      return (
        <g key={edge.edge_id}>
          <path d={pathD} fill="none" stroke="var(--studio-accent-info, #42A0FF)" strokeWidth="2.2" strokeOpacity="0.8" />
          {removable && (
            <g
              className="pointer-events-auto cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                onDisconnectEdge(edge.source, edge.source_handle);
              }}
            >
              <circle cx={midX} cy={midY} r="9" fill="var(--studio-bg-frame)" stroke="var(--studio-border-strong)" />
              <text x={midX} y={midY + 3.5} textAnchor="middle" fontSize="11" fill="var(--studio-text-muted)">×</text>
            </g>
          )}
        </g>
      );
    })}

    {activeWire && (() => {
      const { x1, y1, x2, y2, dashed } = activeWire;
      const dx = Math.max(54, Math.abs(x2 - x1) * 0.45);
      const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      return (
        <g>
          <path d={d} fill="none" stroke="var(--studio-accent-info, #42A0FF)" strokeWidth="2.4" strokeDasharray={dashed ? "6 4" : undefined} />
          <circle cx={x2} cy={y2} r="4" fill="var(--studio-accent-info, #42A0FF)" />
        </g>
      );
    })()}
  </svg>
);

export const DropCreateNodeMenu: React.FC<{
  dropMenu: DropCreateMenuState;
  onSelectType: (type: DmFlowNodeType) => void;
  onCancel: () => void;
}> = ({ dropMenu, onSelectType, onCancel }) => (
  <div
    data-drop-create-menu="1"
    style={{ transform: `translate(${dropMenu.graphX}px, ${dropMenu.graphY - 16}px)` }}
    onMouseDown={(e) => e.stopPropagation()}
    onClick={(e) => e.stopPropagation()}
    className="absolute left-0 top-0 z-40 w-60 overflow-hidden rounded-2xl border border-studio-strong bg-studio-frame shadow-2xl"
  >
    <div className="border-b border-studio bg-studio-native-canvas px-3.5 py-2 text-[10px] font-bold uppercase tracking-wider text-studio-muted">
      Adicionar próximo bloco
    </div>
    <div className="divide-y divide-studio/60">
      {GRAPH_NODE_PALETTE.map((item) => (
        <button
          key={item.type}
          type="button"
          onClick={() => onSelectType(item.type)}
          className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-studio-info transition-colors hover:bg-studio-control-hover"
        >
          <span>+ {item.label}</span>
        </button>
      ))}
      <button
        type="button"
        onClick={onCancel}
        className="flex w-full items-center px-3.5 py-2.5 text-left text-xs font-medium text-studio-muted transition-colors hover:bg-studio-control-hover hover:text-studio-primary"
      >
        Cancelar
      </button>
    </div>
  </div>
);
