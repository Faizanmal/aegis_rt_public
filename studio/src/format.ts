import type { Diagnostic, NativeEvent, RawEvidence, SystemSpec } from './types';

export function formatDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? '—' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatNs(ns?: number | null) {
  if (ns == null || !Number.isFinite(ns)) return '—';
  if (ns >= 1_000_000) return `${(ns / 1_000_000).toFixed(ns < 10_000_000 ? 2 : 1)} ms`;
  if (ns >= 1_000) return `${(ns / 1_000).toFixed(1)} μs`;
  return `${ns} ns`;
}

export function currentWarnings(spec?: SystemSpec | null) {
  if (!spec) return [];
  const services = new Map(spec.services.map((service) => [service.id, service]));
  return spec.interfaces.flatMap((item): Diagnostic[] => {
    const caller = services.get(item.caller_service);
    const server = services.get(item.server_service);
    return caller?.criticality === 'critical' && server?.criticality === 'noncritical'
      ? [{ code: 'critical_to_noncritical_blocking', severity: 'warning', location: `$.interfaces[${spec.interfaces.indexOf(item)}]`, message: `Critical service ${caller.id} makes a blocking call to noncritical service ${server.id}. Native scheduling analysis is still required.` }]
      : [];
  });
}

export function parseEvents(evidence?: RawEvidence | null): NativeEvent[] {
  if (!evidence?.runs) return [];
  const output: NativeEvent[] = [];
  for (const invocation of evidence.runs) {
    for (const line of (invocation.stdout ?? '').split(/\r?\n/)) {
      const start = line.indexOf('{');
      if (start < 0) continue;
      try {
        const value = JSON.parse(line.slice(start)) as Partial<NativeEvent>;
        if (typeof value.event_id === 'string' && typeof value.ns === 'number' && typeof value.event === 'string') {
          output.push(value as NativeEvent);
        }
      } catch { /* non-JSON compiler output is not an instrumentation event */ }
    }
  }
  return output.sort((a, b) => a.ns - b.ns);
}

export function jsonDraft(spec: SystemSpec) {
  return `${JSON.stringify(spec, null, 2)}\n`;
}

export function slug(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
}

export function eventsByRun(evidence: RawEvidence, variant: string, scenario: string, repeat: number) {
  const record = evidence.runs.find((item) => item.variant === variant && item.scenario === scenario && item.repeat === repeat);
  if (!record) return [] as NativeEvent[];
  const output: NativeEvent[] = [];
  for (const line of record.stdout.split(/\r?\n/)) {
    const start = line.indexOf('{');
    if (start < 0) continue;
    try {
      const value = JSON.parse(line.slice(start)) as Partial<NativeEvent>;
      if (typeof value.event_id === 'string' && typeof value.ns === 'number' && typeof value.event === 'string') output.push(value as NativeEvent);
    } catch { /* ignore non-event native diagnostics */ }
  }
  return output.sort((a, b) => a.ns - b.ns);
}
