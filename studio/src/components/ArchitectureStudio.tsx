import { Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, useEdgesState, useNodesState, useReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
import { AlertTriangle, Plus, RotateCcw, Save, Waypoints } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { currentWarnings, slug } from '../format';
import type { ContractInterface, Service, SystemSpec } from '../types';
import { Badge, Button, DiagnosticList, PageTitle, Panel } from './ui';

type ServiceNodeData = { label: string; role: string; criticality: string; selected: boolean };
type FlowNode = Node<ServiceNodeData, 'service'>;
const nodeTypes = { service: ServiceCard };

function ServiceCard({ data, selected }: NodeProps<FlowNode>) {
  return <div className={`service-node ${data.criticality === 'critical' ? 'service-critical' : ''} ${selected || data.selected ? 'service-selected' : ''}`}>
    <Handle type="target" position={Position.Left} />
    <div className="service-node-top"><span className="service-glyph"><Waypoints size={15} /></span>
      <span className={`criticality-mark ${data.criticality}`} title={`${data.criticality} service`} /></div>
    <strong>{data.label.replaceAll('_', ' ')}</strong><small>{data.role} service</small>
    <Handle type="source" position={Position.Right} />
  </div>;
}

function GraphToolbar({ onFit, onReset }: { onFit: () => void; onReset: () => void }) {
  return <div className="graph-toolbar"><Button onClick={onFit}><span>Fit view</span></Button><Button onClick={onReset}><RotateCcw size={14} /> Reset layout</Button></div>;
}

function ArchitectureCanvas({ spec, selectedService, selectedInterface, onSelectService, onSelectInterface }: {
  spec: SystemSpec; selectedService?: string; selectedInterface?: string;
  onSelectService: (id: string) => void; onSelectInterface: (id: string) => void;
}) {
  const layoutKey = `aegis-layout:${spec.system_id}`;
  const saved = useMemo(() => {
    try { return JSON.parse(localStorage.getItem(layoutKey) ?? '{}') as Record<string, { x: number; y: number }>; }
    catch { return {}; }
  }, [layoutKey]);
  const initialNodes = useMemo<FlowNode[]>(() => spec.services.map((service, index) => ({
    id: service.id,
    type: 'service',
    position: saved[service.id] ?? { x: 90 + (index % 2) * 340, y: 70 + Math.floor(index / 2) * 200 },
    data: { label: service.id, role: service.role, criticality: service.criticality, selected: selectedService === service.id },
  })), [spec.services, saved, selectedService]);
  const initialEdges = useMemo<Edge[]>(() => spec.interfaces.map((item) => {
    const caller = spec.services.find((service) => service.id === item.caller_service);
    const server = spec.services.find((service) => service.id === item.server_service);
    const hazard = caller?.criticality === 'critical' && server?.criticality === 'noncritical';
    return { id: item.id, source: item.caller_service, target: item.server_service,
      label: `${item.id} · ${item.transport}`, animated: false, selectable: true,
      className: hazard ? 'edge-hazard' : '',
      style: { stroke: hazard ? 'var(--warning)' : 'var(--teal)', strokeWidth: selectedInterface === item.id ? 2.8 : 1.8 },
      labelStyle: { fill: 'var(--ink-muted)', fontSize: 10, fontWeight: 600 },
      labelBgStyle: { fill: 'var(--surface)', fillOpacity: 0.93 },
      markerEnd: { type: 'arrowclosed' as const, color: hazard ? 'var(--warning)' : 'var(--teal)' },
      data: { hazard },
    };
  }), [spec.interfaces, spec.services, selectedInterface]);
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  const { fitView } = useReactFlow();
  useEffect(() => setNodes(initialNodes), [initialNodes, setNodes]);
  useEffect(() => setEdges(initialEdges), [initialEdges, setEdges]);
  const persistLayout = useCallback(() => {
    const positions = Object.fromEntries(nodes.map(({ id, position }) => [id, position]));
    localStorage.setItem(layoutKey, JSON.stringify(positions));
  }, [layoutKey, nodes]);
  return <div className="graph-area">
    <GraphToolbar onFit={() => void fitView({ padding: 0.25, duration: 250 })} onReset={() => {
      localStorage.removeItem(layoutKey);
      setNodes(initialNodes.map((node, index) => ({ ...node, position: { x: 90 + (index % 2) * 340, y: 70 + Math.floor(index / 2) * 200 } })));
      window.setTimeout(() => void fitView({ padding: 0.25, duration: 200 }), 30);
    }} />
    <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange} onNodeClick={(_, node) => onSelectService(node.id)}
      onEdgeClick={(_, edge) => onSelectInterface(edge.id)} onNodeDragStop={persistLayout}
      onPaneClick={() => {}} nodesConnectable={false} nodesDraggable fitView fitViewOptions={{ padding: 0.25 }}
      minZoom={0.35} maxZoom={1.8} panOnScroll zoomOnDoubleClick={false}
      nodesFocusable edgesFocusable proOptions={{ hideAttribution: true }}>
      <Background color="var(--line-soft)" gap={18} size={1} /><Controls showInteractive={false} />
    </ReactFlow>
  </div>;
}

function InterfaceInspector({ item, services, onUpdate, readOnly = false }: {
  item: ContractInterface; services: Service[]; onUpdate: (value: ContractInterface) => void; readOnly?: boolean;
}) {
  const caller = services.find((service) => service.id === item.caller_service);
  const server = services.find((service) => service.id === item.server_service);
  const hazard = caller?.criticality === 'critical' && server?.criticality === 'noncritical';
  const setTiming = (field: keyof ContractInterface['timing'], value: number) => onUpdate({ ...item, timing: { ...item.timing, [field]: value } });
  return <div className="inspector-body">
    <div className="inspector-kicker">Synchronous QNX Msg</div>
    <h3>{item.id}</h3>
    <div className="field-row"><label htmlFor="iface-name">Interface name</label><input id="iface-name" value={item.name} readOnly={readOnly} onChange={(e) => onUpdate({ ...item, name: slug(e.target.value) || item.name })} /></div>
    <div className="field-row"><label htmlFor="iface-caller">Caller service</label><select id="iface-caller" value={item.caller_service} disabled={readOnly} onChange={(e) => onUpdate({ ...item, caller_service: e.target.value })}>{services.map((service) => <option key={service.id}>{service.id}</option>)}</select></div>
    <div className="field-row"><label htmlFor="iface-server">Server service</label><select id="iface-server" value={item.server_service} disabled={readOnly} onChange={(e) => onUpdate({ ...item, server_service: e.target.value })}>{services.map((service) => <option key={service.id}>{service.id}</option>)}</select></div>
    <div className="divider" />
    <div className="inspector-kicker">Timing contract <Badge tone="supported">Supported</Badge></div>
    <div className="field-row"><label htmlFor="deadline">Response deadline <span>ms</span></label><input id="deadline" type="number" min="1" max="10000" value={item.timing.response_deadline_ms} disabled={readOnly} onChange={(e) => setTiming('response_deadline_ms', Number(e.target.value))} /></div>
    <div className="field-row"><label htmlFor="blocking">Blocking budget <span>ms</span></label><input id="blocking" type="number" min="1" max="10000" value={item.timing.blocking_budget_ms} disabled={readOnly} onChange={(e) => setTiming('blocking_budget_ms', Number(e.target.value))} /></div>
    <div className="field-row"><label htmlFor="age">Maximum sample age <span>ms</span></label><input id="age" type="number" min="1" max="10000" value={item.timing.max_age_ms} disabled={readOnly} onChange={(e) => setTiming('max_age_ms', Number(e.target.value))} /></div>
    <div className="divider" />
    <div className="inspector-kicker">Message contract</div>
    <div className="contract-line"><span>Request</span><code>u32</code></div>
    <div className="contract-line"><span>Response</span><code>u32 + monotonic_ns_u64</code></div>
    <div className="contract-line"><span>Retry</span><code>{item.retry_policy}</code></div>
    <div className="contract-line"><span>Timeout / fallback</span><code>{item.timeout_behavior}</code></div>
    <div className="scenario-pills">{item.verification.map((scenario) => <Badge key={scenario} tone={scenario === 'incorrect_response' ? 'warning' : 'neutral'}>{scenario}</Badge>)}</div>
    {hazard && <div className="hazard-callout"><AlertTriangle size={16} /><span>Critical caller blocks on a noncritical service. Native scheduling analysis is still required.</span></div>}
  </div>;
}

function ServiceInspector({ service, onUpdate, readOnly = false }: { service: Service; onUpdate: (value: Service) => void; readOnly?: boolean }) {
  return <div className="inspector-body">
    <div className="inspector-kicker">Service · stable identifier</div><h3>{service.id}</h3>
    <div className="field-row"><label htmlFor="service-role">Role</label><select id="service-role" value={service.role} disabled={readOnly} onChange={(e) => onUpdate({ ...service, role: e.target.value as Service['role'] })}>{['sensor', 'control', 'diagnostics', 'actuator', 'generic'].map((role) => <option key={role}>{role}</option>)}</select></div>
    <div className="field-row"><label htmlFor="service-criticality">Criticality</label><select id="service-criticality" value={service.criticality} disabled={readOnly} onChange={(e) => onUpdate({ ...service, criticality: e.target.value as Service['criticality'] })}><option>critical</option><option>noncritical</option></select></div>
    <p className="field-help">Identifier edits affect interface and dependency references. Edit those together in the source view.</p>
  </div>;
}

export function ArchitectureStudio({ spec, selectedInterface, onSelectInterface, onChange, onSave, dirty, busy, publicDemo = false }: {
  spec: SystemSpec; selectedInterface: string; onSelectInterface: (id: string) => void;
  onChange: (spec: SystemSpec) => void; onSave: () => void; dirty: boolean; busy: boolean; publicDemo?: boolean;
}) {
  const [selectedService, setSelectedService] = useState(spec.services[0]?.id);
  const [addingService, setAddingService] = useState(false);
  const [serviceId, setServiceId] = useState('new_service');
  const [serviceRole, setServiceRole] = useState<Service['role']>('generic');
  const [addingInterface, setAddingInterface] = useState(false);
  const [newCaller, setNewCaller] = useState(spec.services[0]?.id ?? '');
  const [newServer, setNewServer] = useState(spec.services[1]?.id ?? '');
  const [newInterfaceId, setNewInterfaceId] = useState('new_interface');
  const diagnostics = currentWarnings(spec);
  const selected = spec.services.find((service) => service.id === selectedService);
  const selectedContract = spec.interfaces.find((item) => item.id === selectedInterface);
  const updateService = (updated: Service) => onChange({ ...spec, services: spec.services.map((item) => item.id === updated.id ? updated : item) });
  const updateInterface = (updated: ContractInterface) => {
    const interfaces = spec.interfaces.map((item) => item.id === updated.id ? updated : item);
    const dependencies = spec.dependencies.map((item) => item.interface_id === updated.id
      ? { caller_service: updated.caller_service, server_service: updated.server_service, interface_id: updated.id } : item);
    onChange({ ...spec, interfaces, dependencies });
  };
  const addService = () => {
    const id = slug(serviceId);
    if (!id || spec.services.some((item) => item.id === id) || spec.services.length >= 32) return;
    onChange({ ...spec, services: [...spec.services, { id, role: serviceRole, criticality: 'noncritical' }] });
    setSelectedService(id); setServiceId(''); setAddingService(false);
  };
  const addInterface = () => {
    const id = slug(newInterfaceId);
    if (!id || spec.interfaces.some((item) => item.id === id) || newCaller === newServer || spec.interfaces.length >= 64) return;
    const item: ContractInterface = { id, name: id, caller_service: newCaller, server_service: newServer,
      transport: 'qnx_sync_msg', request: 'u32', response: { value: 'u32', sample_ns: 'monotonic_ns_u64' },
      timing: { blocking_budget_ms: 500, response_deadline_ms: 300, max_age_ms: 200 },
      timeout_behavior: 'return_error', retry_policy: 'never', idempotency: 'single_attempt',
      fallback_policy: 'return_error', response_validation: 'echo_request', verification: ['normal', 'incorrect_response'] };
    onChange({ ...spec, interfaces: [...spec.interfaces, item], dependencies: [...spec.dependencies,
      { caller_service: newCaller, server_service: newServer, interface_id: id }] });
    onSelectInterface(id); setAddingInterface(false); setNewInterfaceId('new_interface');
  };
  const availableToAddInterface = spec.services.length > 1;
  const serviceRelated = selected ? spec.interfaces.filter((item) => item.caller_service === selected.id || item.server_service === selected.id) : [];
  return <div className="workspace-page">
    <PageTitle eyebrow="SYSTEM MODEL / ARCHITECTURE" title="Architecture studio" description={publicDemo ? 'Explore the read-only system topology and native Msg relationships.' : 'Explore services and the native Msg relationships defined by this system specification.'} actions={publicDemo ? <Badge>READ-ONLY SNAPSHOT</Badge> : <><span className="saved-indicator">{dirty ? 'Unsaved draft' : 'Saved version'}</span><Button variant="primary" disabled={!dirty || busy} onClick={onSave}><Save size={15} /> Save spec version</Button></>} />
    <div className="architecture-summary"><span><strong>{spec.services.length}</strong> services</span><span><strong>{spec.interfaces.length}</strong> interfaces</span><span><span className="legend-dot legend-supported" /> Supported · synchronous QNX Msg</span><span><span className="legend-dot legend-hazard" /> Potential blocking hazard</span><span className="layout-saved">Layout saved on this device</span></div>
    <div className="architecture-layout">
      <Panel className="graph-panel" title="Service topology" subtitle="Drag to arrange · select a service or edge to inspect" action={!publicDemo && <div className="inline-actions"><Button onClick={() => setAddingService((v) => !v)}><Plus size={14} /> Add service</Button><Button onClick={() => setAddingInterface((v) => !v)} disabled={!availableToAddInterface}><Plus size={14} /> Add interface</Button></div>}>
        {(addingService || addingInterface) && <div className="add-model-bar">
          {addingService && <div className="add-model-form"><strong>New service</strong><label>Identifier<input value={serviceId} onChange={(e) => setServiceId(e.target.value)} placeholder="e.g. safety_monitor" /></label><label>Role<select value={serviceRole} onChange={(e) => setServiceRole(e.target.value as Service['role'])}>{['sensor', 'control', 'diagnostics', 'actuator', 'generic'].map((role) => <option key={role}>{role}</option>)}</select></label><Button variant="primary" onClick={addService}>Add service</Button><button className="text-button" onClick={() => setAddingService(false)}>Cancel</button></div>}
          {addingInterface && <div className="add-model-form"><strong>New supported interface</strong><label>Identifier<input value={newInterfaceId} onChange={(e) => setNewInterfaceId(e.target.value)} /></label><label>Caller<select value={newCaller} onChange={(e) => setNewCaller(e.target.value)}>{spec.services.map((s) => <option key={s.id}>{s.id}</option>)}</select></label><label>Server<select value={newServer} onChange={(e) => setNewServer(e.target.value)}>{spec.services.map((s) => <option key={s.id}>{s.id}</option>)}</select></label><Button variant="primary" onClick={addInterface}>Add Msg interface</Button><button className="text-button" onClick={() => setAddingInterface(false)}>Cancel</button></div>}
        </div>}
        <ReactFlowProvider><ArchitectureCanvas key={`${spec.system_id}-${spec.interfaces.map((x) => x.id).join(',')}`} spec={spec} selectedService={selectedService} selectedInterface={selectedInterface} onSelectService={(id) => { setSelectedService(id); onSelectInterface(''); }} onSelectInterface={(id) => { onSelectInterface(id); setSelectedService(''); }} /></ReactFlowProvider>
      </Panel>
      <Panel className="inspector-panel" title="Inspector" subtitle="Specification fields sync with the contract source">
        {selectedContract ? <InterfaceInspector item={selectedContract} services={spec.services} onUpdate={updateInterface} readOnly={publicDemo} />
          : selected ? <><ServiceInspector service={selected} onUpdate={updateService} readOnly={publicDemo} /><div className="inspector-related">{serviceRelated.map((item) => <button className="related-row" key={item.id} onClick={() => onSelectInterface(item.id)}><Waypoints size={13} /><span>{item.id}</span><span>{item.caller_service === selected.id ? 'outbound' : 'inbound'}</span></button>)}{serviceRelated.length === 0 && <p className="field-help">No declared communication relationships.</p>}</div></>
            : <div className="select-hint">Select a service node or interface edge to inspect its contract.</div>}
      </Panel>
    </div>
    <Panel title="Architecture diagnostics" subtitle="Static analysis flags possible hazards; it does not prove schedulability or deadlock freedom." className="diagnostics-panel">
      <DiagnosticList diagnostics={diagnostics} />
    </Panel>
  </div>;
}
