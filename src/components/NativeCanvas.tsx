"use client";

/**
 * Decision map for the AI-native design: triggers on the left, decisions in three lanes
 * (person, AI agent, system). Drag a decision sideways to reorder it or into another lane to
 * change who makes it. Drag from its right edge to another decision to add a "then" arrow.
 * Hand-overs are drawn dashed in the primary colour; set them in the inspector.
 */
import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useNodesState,
  type Connection, type Edge, type Node, type NodeChange, type NodeProps, type OnNodeDrag,
} from "@xyflow/react";
import type { NativeDecision, NativeDesign, NativeLane } from "@/domain/native";
import { LANE_H } from "./ProcessCanvas";

const NODE_W = 184;
const NODE_H = 84;
const TRIGGER_W = 150;
const OFFSET = TRIGGER_W + 60;
const LANE_LEFT = -190;
const GRID = 20;
const START_ZOOM = 0.8;

export const NATIVE_LANES: Array<{ lane: NativeLane; label: string }> = [
  { lane: "human", label: "Person" },
  { lane: "agent", label: "AI agent" },
  { lane: "system", label: "System" },
];

type DecisionData = { d: NativeDecision; editable: boolean; money: (n: number) => string };
type TriggerData = { label: string; editable: boolean };
type LaneData = { label: string; lane: NativeLane; width: number };

function meta(d: NativeDecision, money: (n: number) => string): string {
  if (d.lane === "agent") return `L${d.level} · acts alone ≥ ${d.confidence}%${d.limit !== null ? ` · up to ${money(d.limit)}` : ""}`;
  if (d.lane === "system") return "Rules and transactions";
  return d.caseShare > 0 ? `${d.caseShare}% of cases` : "Takes hand-overs";
}

function DecisionNode({ data, selected }: NodeProps<Node<DecisionData>>) {
  const { d, editable, money } = data;
  return (
    <div className={`pnode nnode s-${d.lane} ${selected ? "sel" : ""}`} style={{ width: NODE_W, minHeight: NODE_H }}>
      <Handle type="target" position={Position.Left} isConnectable={editable} />
      <span className="pnode-name">{d.question}</span>
      <span className="pnode-meta">{meta(d, money)}</span>
      <Handle type="source" position={Position.Right} isConnectable={editable} />
    </div>
  );
}

function TriggerNode({ data }: NodeProps<Node<TriggerData>>) {
  return (
    <div className="ntrigger" style={{ width: TRIGGER_W }}>
      <small>Trigger</small>
      <b>{data.label}</b>
      <Handle type="source" position={Position.Right} isConnectable={data.editable} />
    </div>
  );
}

function LaneNode({ data }: NodeProps<Node<LaneData>>) {
  return (
    <div className={`plane plane-${data.lane}`} style={{ width: data.width, height: LANE_H }}>
      <span className="plane-label"><i className={`dot ${data.lane === "human" ? "d-run" : data.lane === "agent" ? "d-build" : "d-find"}`} />{data.label}</span>
    </div>
  );
}

const nodeTypes = { decision: DecisionNode, trigger: TriggerNode, lane: LaneNode };

interface Props {
  design: NativeDesign;
  editable: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (design: NativeDesign) => void;
  money: (n: number) => string;
}

function Canvas({ design, editable, selected, onSelect, onChange, money }: Props) {
  const laneIndex = (l: NativeLane) => NATIVE_LANES.findIndex((x) => x.lane === l);
  const maxX = Math.max(0, ...design.decisions.map((d) => d.x)) + OFFSET + NODE_W + 200;

  const built = useMemo<Node[]>(() => {
    const lanes: Node<LaneData>[] = NATIVE_LANES.map((l, i) => ({
      id: `lane-${l.lane}`, type: "lane", position: { x: LANE_LEFT, y: i * LANE_H }, data: { label: l.label, lane: l.lane, width: maxX - LANE_LEFT },
      draggable: false, selectable: false, connectable: false, zIndex: -1, focusable: false,
    }));
    // Triggers stack in the agent and system lanes, where work arrives.
    const triggers: Node<TriggerData>[] = design.triggers.map((t, i) => ({
      id: t.id, type: "trigger", position: { x: 0, y: (1 + (i % 2)) * LANE_H + (LANE_H - 64) / 2 + Math.floor(i / 2) * 12 },
      data: { label: t.label, editable }, draggable: false, selectable: false, connectable: editable,
    }));
    const decisions: Node<DecisionData>[] = design.decisions.map((d) => ({
      id: d.id, type: "decision", position: { x: d.x + OFFSET, y: laneIndex(d.lane) * LANE_H + (LANE_H - NODE_H) / 2 },
      data: { d, editable, money }, selected: d.id === selected, draggable: editable, connectable: editable,
    }));
    return [...lanes, ...triggers, ...decisions];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [design, editable, selected]);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(built);
  useEffect(() => setNodes(built), [built, setNodes]);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);

  const edges: Edge[] = [
    ...design.triggers.flatMap((t) => t.next.map((to) => ({ id: `n|${t.id}|${to}`, source: t.id, target: to }))),
    ...design.decisions.flatMap((d) => d.next.map((to) => ({ id: `n|${d.id}|${to}`, source: d.id, target: to }))),
  ].map((e) => ({ ...e, type: "smoothstep", selected: e.id === selectedEdge, markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 }, className: "pedge", deletable: editable }));
  for (const d of design.decisions) {
    if (!d.handoverTo) continue;
    const id = `h|${d.id}|${d.handoverTo}`;
    edges.push({
      id, source: d.id, target: d.handoverTo, type: "smoothstep", selected: id === selectedEdge, className: "nhandover", deletable: editable,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: "var(--rust)" },
    });
  }

  const removeEdge = useCallback((edgeId: string) => {
    const [kind, from, to] = edgeId.split("|");
    if (kind === "h") onChange({ ...design, decisions: design.decisions.map((d) => (d.id === from ? { ...d, handoverTo: null } : d)) });
    else onChange({
      ...design,
      triggers: design.triggers.map((t) => (t.id === from ? { ...t, next: t.next.filter((x) => x !== to) } : t)),
      decisions: design.decisions.map((d) => (d.id === from ? { ...d, next: d.next.filter((x) => x !== to) } : d)),
    });
  }, [design, onChange]);

  const onDragStop: OnNodeDrag = useCallback((_e, node) => {
    if (node.type !== "decision") return;
    const d = design.decisions.find((x) => x.id === node.id);
    if (!d) return;
    const x = Math.max(0, Math.round((node.position.x - OFFSET) / GRID) * GRID);
    const li = Math.min(NATIVE_LANES.length - 1, Math.max(0, Math.floor((node.position.y + NODE_H / 2) / LANE_H)));
    const lane = NATIVE_LANES[li].lane;
    if (x === d.x && lane === d.lane) { setNodes(built); return; }
    const level = lane === d.lane ? d.level : lane === "agent" ? 3 : lane === "system" ? 4 : 0;
    onChange({ ...design, decisions: design.decisions.map((y) => (y.id === d.id ? { ...y, x, lane, level } : y)) });
  }, [design, built, onChange, setNodes]);

  const handleConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target || c.source === c.target || !design.decisions.some((d) => d.id === c.target)) return;
    const add = (xs: string[]) => (xs.includes(c.target!) ? xs : [...xs, c.target!]);
    onChange({
      ...design,
      triggers: design.triggers.map((t) => (t.id === c.source ? { ...t, next: add(t.next) } : t)),
      decisions: design.decisions.map((d) => (d.id === c.source ? { ...d, next: add(d.next) } : d)),
    });
  }, [design, onChange]);

  const handleNodesChange = useCallback((changes: NodeChange[]) => {
    onNodesChange(changes.filter((c) => c.type !== "remove" && c.type !== "select"));
  }, [onNodesChange]);

  return (
    <div className="pcanvas" style={{ height: Math.round(NATIVE_LANES.length * LANE_H * START_ZOOM) + 46 }}>
      <ReactFlow
        nodes={nodes} edges={edges} nodeTypes={nodeTypes}
        onNodesChange={handleNodesChange}
        onNodeDragStop={onDragStop}
        onNodeClick={(_e, n) => { if (n.type === "decision") { onSelect(n.id); setSelectedEdge(null); } }}
        onEdgeClick={(_e, ed) => { setSelectedEdge(ed.id); onSelect(null); }}
        onPaneClick={() => setSelectedEdge(null)}
        onConnect={handleConnect}
        onEdgesDelete={(eds) => eds.forEach((ed) => removeEdge(ed.id))}
        nodesDraggable={editable} nodesConnectable={editable} edgesFocusable={editable}
        deleteKeyCode={editable ? ["Backspace", "Delete"] : null}
        snapToGrid snapGrid={[GRID, GRID]}
        defaultViewport={{ x: Math.round(-LANE_LEFT * START_ZOOM) + 4, y: 4, zoom: START_ZOOM }}
        panOnScroll zoomOnScroll={false} minZoom={0.3} maxZoom={1.6}
        translateExtent={[[LANE_LEFT - 200, -200], [maxX + 800, NATIVE_LANES.length * LANE_H + 200]]}
        proOptions={{ hideAttribution: true }}
        aria-label="Decision map, AI-native"
      >
        <Background gap={GRID} size={1} color="var(--line)" />
        <Controls showInteractive={false} />
      </ReactFlow>
      {editable && selectedEdge && (
        <div className="pedge-bar">
          <span>{selectedEdge.startsWith("h|") ? "Hand-over selected" : "Arrow selected"}</span>
          <button className="btn btn-sm" onClick={() => { removeEdge(selectedEdge); setSelectedEdge(null); }}>Remove</button>
        </div>
      )}
    </div>
  );
}

export function NativeCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
