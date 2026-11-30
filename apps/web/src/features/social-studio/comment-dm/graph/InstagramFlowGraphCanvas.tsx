import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgenteRegistro,
  CommentDmFlowNode,
  CommentDmOpeningMessage,
  CreateCommentDmRuleInput,
  DmFlowNodeType,
  FlowGraphData,
  MetaMediaCatalogItem,
  PublicDeliverableRecord,
  WorkflowVisual,
} from "@criativo/contracts";
import type { GuidedFlowDraftState } from "../builder/guided-flow-serializer";
import {
  applyGraphEdgeToNodes,
  buildGraphFromRuleNodes,
  computeTidyInstagramGraph,
  createDefaultFlowNode,
  describeFlowGraphNodes,
  GRAPH_OPENING_NODE_ID,
  removeGraphEdgeFromNodes,
} from "./flow-graph-compiler";
import type { FlowValidationIssue } from "./flow-graph-validator";
import {
  CanvasEdgesSvgLayer,
  CanvasToolbarOverlay,
  CanvasZoomOverlay,
  DropCreateNodeMenu,
  useCanvasHandleCoords,
  useDismissOnOutsideClick,
  type DropCreateMenuState,
} from "./InstagramFlowCanvasOverlays";
import { InstagramFlowInspector } from "./InstagramFlowInspector";
import { InstagramFlowNodeCard } from "./InstagramFlowNodeCard";

export interface InstagramFlowGraphCanvasProps {
  draft: GuidedFlowDraftState;
  ruleSnapshot: CreateCommentDmRuleInput;
  validationIssues: FlowValidationIssue[];
  focusedNodeId?: string | null;
  mediaItems: MetaMediaCatalogItem[];
  loadingMedia: boolean;
  mediaError?: string | null;
  deliverables: PublicDeliverableRecord[];
  agentes: AgenteRegistro[];
  workflows: WorkflowVisual[];
  onPatchDraft: (patch: Partial<GuidedFlowDraftState>) => void;
  onRefreshMedia: () => Promise<void>;
  onOpenInstagramConfig?: () => void;
  onChangeFlow: (patch: {
    opening_message?: CommentDmOpeningMessage;
    flow_nodes?: CommentDmFlowNode[];
    flow_graph?: FlowGraphData;
  }) => void;
}

const NODE_WIDTH = 264;

interface DragConnectState {
  sourceNodeId: string;
  handleId: string;
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

export const InstagramFlowGraphCanvas: React.FC<InstagramFlowGraphCanvasProps> = ({
  draft,
  ruleSnapshot,
  validationIssues,
  focusedNodeId,
  mediaItems,
  loadingMedia,
  mediaError,
  deliverables,
  agentes,
  workflows,
  onPatchDraft,
  onRefreshMedia,
  onOpenInstagramConfig,
  onChangeFlow,
}) => {
  const nodes = ruleSnapshot.flow_nodes ?? [];
  const opening = ruleSnapshot.opening_message;

  const graph = useMemo(
    () => buildGraphFromRuleNodes(opening, nodes, ruleSnapshot.flow_graph),
    [opening, nodes, ruleSnapshot.flow_graph],
  );

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(GRAPH_OPENING_NODE_ID);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pan, setPan] = useState({ x: graph.viewport?.x ?? 0, y: graph.viewport?.y ?? 0 });
  const [zoom, setZoom] = useState(graph.viewport?.zoom ?? 1);
  const [dragConnect, setDragConnect] = useState<DragConnectState | null>(null);
  const [hoverTargetNodeId, setHoverTargetNodeId] = useState<string | null>(null);
  const [dropMenu, setDropMenu] = useState<DropCreateMenuState | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const dragRef = useRef<{
    kind: "node" | "pan";
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    if (focusedNodeId) setSelectedNodeId(focusedNodeId);
  }, [focusedNodeId]);

  const posMap = useMemo(
    () => new Map(graph.positions.map((p) => [p.node_id, p])),
    [graph.positions],
  );

  const errorNodeIds = useMemo(
    () => new Set(validationIssues.filter((i) => i.severity === "error").map((i) => i.node_id)),
    [validationIssues],
  );

  const descriptors = useMemo(() => describeFlowGraphNodes(ruleSnapshot), [ruleSnapshot]);
  const connectedHandles = useMemo(
    () => new Set(graph.edges.map((e) => `${e.source}::${e.source_handle}`)),
    [graph.edges],
  );
  const layoutSig = useMemo(
    () =>
      `${graph.positions.map((p) => `${p.node_id}:${p.x},${p.y}`).join("|")}#${descriptors
        .map((d) => `${d.id}:${d.previewText.length}:${d.outputs.length}`)
        .join("|")}`,
    [graph.positions, descriptors],
  );
  const handleCoords = useCanvasHandleCoords(worldRef, zoom, layoutSig);

  const clientToGraphCoords = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    };
  };

  const findDropTargetNodeAt = (clientX: number, clientY: number, sourceNodeId: string): string | null => {
    const el = document.elementFromPoint(clientX, clientY);
    const card = el?.closest<HTMLElement>("[data-flow-node-id]");
    if (!card) return null;
    const targetId = card.dataset.flowNodeId;
    const allowInput = card.dataset.flowAllowInput === "1";
    if (!targetId || !allowInput || targetId === sourceNodeId) return null;
    return targetId;
  };

  // Drag-to-Connect global: nunca fica preso no cursor e abre menu flutuante ao soltar no vazio
  useEffect(() => {
    if (!dragConnect) return;

    const onWinMove = (e: MouseEvent) => {
      const pt = clientToGraphCoords(e.clientX, e.clientY);
      setDragConnect((prev) => (prev ? { ...prev, curX: pt.x, curY: pt.y } : null));
      setHoverTargetNodeId(findDropTargetNodeAt(e.clientX, e.clientY, dragConnect.sourceNodeId));
    };

    const onWinUp = (e: MouseEvent) => {
      const targetId = findDropTargetNodeAt(e.clientX, e.clientY, dragConnect.sourceNodeId);
      const pt = clientToGraphCoords(e.clientX, e.clientY);
      if (targetId) {
        const updated = applyGraphEdgeToNodes(opening, nodes, {
          source: dragConnect.sourceNodeId,
          source_handle: dragConnect.handleId,
          target: targetId,
        });
        onChangeFlow({
          opening_message: updated.opening,
          flow_nodes: updated.nodes,
          flow_graph: buildGraphFromRuleNodes(updated.opening, updated.nodes, graph),
        });
        setDropMenu(null);
      } else {
        setDropMenu({
          sourceNodeId: dragConnect.sourceNodeId,
          handleId: dragConnect.handleId,
          startX: dragConnect.startX,
          startY: dragConnect.startY,
          graphX: Math.max(dragConnect.startX + 48, pt.x),
          graphY: pt.y,
        });
      }
      setDragConnect(null);
      setHoverTargetNodeId(null);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDragConnect(null);
        setHoverTargetNodeId(null);
      }
    };

    window.addEventListener("mousemove", onWinMove);
    window.addEventListener("mouseup", onWinUp);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousemove", onWinMove);
      window.removeEventListener("mouseup", onWinUp);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dragConnect, pan.x, pan.y, zoom, opening, nodes, graph, onChangeFlow]);

  useDismissOnOutsideClick(Boolean(dropMenu), "[data-drop-create-menu]", () => setDropMenu(null));
  useDismissOnOutsideClick(paletteOpen, "[data-palette-menu]", () => setPaletteOpen(false));

  const handleMouseMove = (e: React.MouseEvent) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.kind === "pan") {
      setPan({ x: d.origX + (e.clientX - d.startClientX), y: d.origY + (e.clientY - d.startClientY) });
      return;
    }
    if (d.kind === "node" && d.nodeId) {
      const nextX = Math.round(d.origX + (e.clientX - d.startClientX) / zoom);
      const nextY = Math.round(d.origY + (e.clientY - d.startClientY) / zoom);
      const nextPositions = graph.positions.map((p) =>
        p.node_id === d.nodeId ? { ...p, x: nextX, y: nextY } : p,
      );
      onChangeFlow({ flow_graph: { ...graph, positions: nextPositions, viewport: { x: pan.x, y: pan.y, zoom } } });
    }
  };

  const handleAddNode = (type: DmFlowNodeType) => {
    const created = createDefaultFlowNode(type);
    const basePos = posMap.get(selectedNodeId ?? GRAPH_OPENING_NODE_ID) ?? { x: 400, y: 80 };
    const nextNodes = [...nodes, created];
    const nextGraph: FlowGraphData = {
      ...graph,
      positions: [...graph.positions, { node_id: created.node_id, x: basePos.x + 320, y: basePos.y }],
    };
    onChangeFlow({ flow_nodes: nextNodes, flow_graph: nextGraph });
    setSelectedNodeId(created.node_id);
    setPaletteOpen(false);
  };

  const handleCreateAndConnectFromMenu = (type: DmFlowNodeType) => {
    if (!dropMenu) return;
    const created = createDefaultFlowNode(type);
    const connected = applyGraphEdgeToNodes(opening, [...nodes, created], {
      source: dropMenu.sourceNodeId,
      source_handle: dropMenu.handleId,
      target: created.node_id,
    });
    const nextGraphBase: FlowGraphData = {
      ...graph,
      positions: [
        ...graph.positions,
        { node_id: created.node_id, x: Math.round(dropMenu.graphX), y: Math.round(Math.max(24, dropMenu.graphY - 42)) },
      ],
    };
    onChangeFlow({
      opening_message: connected.opening,
      flow_nodes: connected.nodes,
      flow_graph: buildGraphFromRuleNodes(connected.opening, connected.nodes, nextGraphBase),
    });
    setSelectedNodeId(created.node_id);
    setDropMenu(null);
  };

  const handleAutoOrganize = () => {
    const tidy = computeTidyInstagramGraph(opening, nodes, graph);
    onChangeFlow({ flow_graph: { ...tidy, viewport: { x: 0, y: 0, zoom: 1 } } });
    setPan({ x: 0, y: 0 });
    setZoom(1);
    setDropMenu(null);
  };

  const handleDisconnectEdge = (source: string, source_handle: string) => {
    const updated = removeGraphEdgeFromNodes(opening, nodes, { source, source_handle });
    onChangeFlow({
      opening_message: updated.opening,
      flow_nodes: updated.nodes,
      flow_graph: buildGraphFromRuleNodes(updated.opening, updated.nodes, graph),
    });
  };

  const handleUpdateNode = (nodeId: string, updater: (prev: CommentDmFlowNode) => CommentDmFlowNode) => {
    const nextNodes = nodes.map((n) => (n.node_id === nodeId ? updater(n) : n));
    onChangeFlow({ flow_nodes: nextNodes, flow_graph: buildGraphFromRuleNodes(opening, nextNodes, graph) });
  };

  const handleDuplicateNode = (nodeId: string) => {
    const orig = nodes.find((n) => n.node_id === nodeId);
    if (!orig) return;
    const copy: CommentDmFlowNode = {
      ...orig,
      node_id: `${orig.node_id}_copy_${Date.now().toString(36).slice(-4)}`,
      label: `${orig.label || orig.type} (Cópia)`,
      next_node_id: null,
      buttons: orig.buttons?.map((b) => ({ ...b, target_node_id: null })),
    };
    const origPos = posMap.get(nodeId) ?? { x: 380, y: 120 };
    const nextNodes = [...nodes, copy];
    onChangeFlow({
      flow_nodes: nextNodes,
      flow_graph: {
        ...buildGraphFromRuleNodes(opening, nextNodes, graph),
        positions: [...graph.positions, { node_id: copy.node_id, x: origPos.x + 50, y: origPos.y + 190 }],
      },
    });
    setSelectedNodeId(copy.node_id);
  };

  const handleDeleteNode = (nodeId: string) => {
    const nextNodes = nodes
      .filter((n) => n.node_id !== nodeId)
      .map((n) => ({
        ...n,
        next_node_id: n.next_node_id === nodeId ? null : n.next_node_id,
        buttons: n.buttons?.map((b) => (b.target_node_id === nodeId ? { ...b, target_node_id: null } : b)),
      }));
    const nextOpening = opening.next_node_id === nodeId ? { ...opening, next_node_id: null } : opening;
    onChangeFlow({
      opening_message: nextOpening,
      flow_nodes: nextNodes,
      flow_graph: buildGraphFromRuleNodes(nextOpening, nextNodes, graph),
    });
    setSelectedNodeId(GRAPH_OPENING_NODE_ID);
  };

  const activeWire = dragConnect
    ? { x1: dragConnect.startX, y1: dragConnect.startY, x2: dragConnect.curX, y2: dragConnect.curY, dashed: true }
    : dropMenu
      ? { x1: dropMenu.startX, y1: dropMenu.startY, x2: dropMenu.graphX, y2: dropMenu.graphY + 18, dashed: false }
      : null;

  return (
    <div className="flex flex-1 overflow-hidden">
      <div
        ref={canvasRef}
        className={`relative flex-1 overflow-hidden bg-studio-inset ${
          isPanning ? "cursor-grabbing select-none" : "cursor-grab"
        }`}
        style={{
          backgroundImage:
            "radial-gradient(color-mix(in srgb, var(--studio-border-strong) 55%, transparent) 1px, transparent 1px)",
          backgroundSize: `${22 * zoom}px ${22 * zoom}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
        onMouseDown={(e) => {
          if (e.button !== 0 && e.button !== 1) return;
          const targetEl = e.target as HTMLElement | null;
          if (targetEl?.closest("[data-flow-node-id], [data-canvas-overlay], [data-drop-create-menu], button, input, textarea")) {
            return;
          }
          setDropMenu(null);
          setPaletteOpen(false);
          setIsPanning(true);
          dragRef.current = { kind: "pan", startClientX: e.clientX, startClientY: e.clientY, origX: pan.x, origY: pan.y };
        }}
        onMouseMove={handleMouseMove}
        onMouseUp={() => { dragRef.current = null; setIsPanning(false); }}
        onMouseLeave={() => { dragRef.current = null; setIsPanning(false); }}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.08 : -0.08;
            setZoom((z) => Math.max(0.5, Math.min(1.6, Number((z + delta).toFixed(2)))));
            return;
          }
          setPan((prev) => ({ x: prev.x - e.deltaX, y: prev.y - e.deltaY }));
        }}
      >
        <CanvasToolbarOverlay
          paletteOpen={paletteOpen}
          isDraggingConnect={Boolean(dragConnect)}
          onTogglePalette={() => setPaletteOpen((v) => !v)}
          onAddNode={handleAddNode}
          onAutoOrganize={handleAutoOrganize}
        />

        <CanvasZoomOverlay
          zoom={zoom}
          onZoomOut={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
          onZoomIn={() => setZoom((z) => Math.min(1.6, Number((z + 0.1).toFixed(2))))}
          onReset={() => { setPan({ x: 0, y: 0 }); setZoom(1); }}
        />

        <div ref={worldRef} style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "0 0" }} className="relative h-full w-full">
          <CanvasEdgesSvgLayer
            edges={graph.edges}
            posMap={posMap}
            descriptors={descriptors}
            handleCoords={handleCoords}
            nodeWidth={NODE_WIDTH}
            activeWire={activeWire}
            onDisconnectEdge={handleDisconnectEdge}
          />

          {descriptors.map((desc) => {
            const pos = posMap.get(desc.id) ?? { x: 60, y: 80 };
            return (
              <InstagramFlowNodeCard
                key={desc.id}
                descriptor={desc}
                x={pos.x}
                y={pos.y}
                selected={selectedNodeId === desc.id}
                hasError={errorNodeIds.has(desc.id)}
                isDropTargetActive={Boolean(dragConnect && desc.allowInput && dragConnect.sourceNodeId !== desc.id)}
                isDropHovered={hoverTargetNodeId === desc.id}
                connectingFromHandle={dragConnect ? { nodeId: dragConnect.sourceNodeId, handleId: dragConnect.handleId } : null}
                connectedHandles={connectedHandles}
                onSelect={(id) => { setSelectedNodeId(id); setDropMenu(null); }}
                onMouseDownCard={(e, nodeId) => {
                  e.stopPropagation();
                  setDropMenu(null);
                  const cur = posMap.get(nodeId) ?? { x: 60, y: 80 };
                  dragRef.current = { kind: "node", nodeId, startClientX: e.clientX, startClientY: e.clientY, origX: cur.x, origY: cur.y };
                }}
                onStartDragConnect={(e, nodeId, handleId, handleIdx) => {
                  const curPos = posMap.get(nodeId) ?? { x: 60, y: 80 };
                  const measured = handleCoords.outputs.get(`${nodeId}::${handleId}`);
                  const btnRect = e.currentTarget.getBoundingClientRect();
                  const startPt = measured ?? clientToGraphCoords(btnRect.left + btnRect.width / 2, btnRect.top + btnRect.height / 2);
                  const pt = clientToGraphCoords(e.clientX, e.clientY);
                  setDropMenu(null);
                  setDragConnect({
                    sourceNodeId: nodeId,
                    handleId,
                    startX: startPt.x || curPos.x + NODE_WIDTH,
                    startY: startPt.y || curPos.y + 120 + handleIdx * 34,
                    curX: pt.x,
                    curY: pt.y,
                  });
                }}
                onDuplicateNode={handleDuplicateNode}
                onDeleteNode={handleDeleteNode}
              />
            );
          })}

          {dropMenu && (
            <DropCreateNodeMenu
              dropMenu={dropMenu}
              onSelectType={handleCreateAndConnectFromMenu}
              onCancel={() => setDropMenu(null)}
            />
          )}
        </div>
      </div>

      <InstagramFlowInspector
        selectedNodeId={selectedNodeId}
        draft={draft}
        mediaItems={mediaItems}
        loadingMedia={loadingMedia}
        mediaError={mediaError}
        nodes={nodes}
        openingText={opening.text}
        openingButtonLabel={opening.button_label}
        openingNextNodeId={opening.next_node_id ?? null}
        deliverables={deliverables}
        agentes={agentes}
        workflows={workflows}
        onClose={() => setSelectedNodeId(null)}
        onPatchDraft={onPatchDraft}
        onRefreshMedia={onRefreshMedia}
        onOpenInstagramConfig={onOpenInstagramConfig}
        onUpdateOpening={(patch) =>
          onChangeFlow({
            opening_message: { ...opening, ...patch },
            flow_graph: buildGraphFromRuleNodes({ ...opening, ...patch }, nodes, graph),
          })
        }
        onUpdateNode={handleUpdateNode}
        onDuplicateNode={handleDuplicateNode}
        onDeleteNode={handleDeleteNode}
      />
    </div>
  );
};
