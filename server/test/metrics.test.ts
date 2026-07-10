import { describe, it, expect } from 'vitest';
import { api } from './helpers.js';

describe('metrics (/metrics)', () => {
  it('exposes Prometheus metrics including HTTP request counters and durations', async () => {
    // Generate some traffic so the counters have samples.
    await api().get('/api/health');
    await api().get('/api/health');

    const res = await api().get('/metrics');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('http_requests_total');
    expect(res.text).toContain('http_request_duration_seconds');
    // The /api/health route should appear as a low-cardinality label.
    expect(res.text).toMatch(/route="\/api\/health"/);
  });

  it('labels the matched route pattern, not raw ids', async () => {
    // Hit a param route (404 is fine — the point is the label shape).
    await api().get('/api/concierges/00000000-0000-0000-0000-000000000000/availability?start=x&end=y');
    const res = await api().get('/metrics');
    // Raw UUID must not leak into a label; the pattern is used instead.
    expect(res.text).not.toContain('00000000-0000-0000-0000-000000000000');
  });
});
