import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, downloadBlob, newRequestKey } from './api';

describe('typed local API client', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('uses the same-origin API and returns target readiness without a fake green state', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      backend: 'ready', sdk: { status: 'ready', compiler: 'qcc', detail: null },
      target: { status: 'unavailable', detail: 'qnx-lab readiness check failed or timed out' },
      target_allowlist: ['qnx-lab'],
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await api.readiness();
    expect(fetchMock.mock.calls[0][0]).toBe('/v1/readiness');
    expect(result.sdk.status).toBe('ready');
    expect(result.target.status).toBe('unavailable');
  });

  it('normalizes backend validation errors and retains diagnostics', async () => {
    const payload = { detail: { result: 'FAIL', diagnostics: [{ code: 'unsupported_transport', location: '$.interfaces[0].transport' }] } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), {
      status: 422, headers: { 'content-type': 'application/json' },
    })));
    await expect(api.validate('industrial_demo')).rejects.toMatchObject({
      name: 'ApiClientError', status: 422,
      details: expect.objectContaining({ diagnostics: expect.any(Array) }),
    });
  });

  it('gives a useful disconnected state when the backend cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network unavailable')));
    await expect(api.health()).rejects.toMatchObject({ name: 'ApiClientError', status: undefined });
    await expect(api.health()).rejects.toThrow(/disconnected/i);
  });

  it('creates stable-format idempotency keys for safe run retries', () => {
    expect(newRequestKey()).toMatch(/^[a-f0-9]{32}$/);
    expect(newRequestKey()).not.toBe(newRequestKey());
  });

  it('does not accept path-like artifact names through the typed API surface', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ name: 'system.c', content: '', sha256: 'a'.repeat(64) }), {
      status: 200, headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    await api.artifact('industrial_demo', 'control_sensor_sample', 'system.c');
    expect(fetchMock.mock.calls[0][0]).toBe('/v1/specifications/industrial_demo/artifacts/control_sensor_sample/system.c');
  });

  it('starts evidence downloads from a connected and sanitized anchor', () => {
    const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:aegis-test') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.isConnected).toBe(true);
      expect(this.download).toBe('aegis-run.zip');
    });
    vi.useFakeTimers();
    try {
      downloadBlob(new Blob(['evidence']), '../aegis-run.zip');
      expect(click).toHaveBeenCalledOnce();
      expect(document.querySelector('a[download]')).toBeNull();
      vi.runAllTimers();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:aegis-test');
    } finally {
      vi.useRealTimers();
      if (originalCreate) Object.defineProperty(URL, 'createObjectURL', originalCreate);
      else Reflect.deleteProperty(URL, 'createObjectURL');
      if (originalRevoke) Object.defineProperty(URL, 'revokeObjectURL', originalRevoke);
      else Reflect.deleteProperty(URL, 'revokeObjectURL');
      click.mockRestore();
    }
  });
});
