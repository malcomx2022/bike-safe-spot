import { describe, it, expect } from 'vitest';
import { api } from './helpers.js';

describe('health, readiness & security headers', () => {
  it('liveness returns status + uptime', async () => {
    const res = await api().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.uptime).toBe('number');
    expect(typeof res.body.timestamp).toBe('string');
  });

  it('readiness checks the database', async () => {
    const res = await api().get('/api/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready', db: 'up' });
  });

  it('sets security headers (helmet) and echoes a request id', async () => {
    const res = await api().get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeTruthy();
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('honours an inbound x-request-id', async () => {
    const res = await api().get('/api/health').set('x-request-id', 'trace-123');
    expect(res.headers['x-request-id']).toBe('trace-123');
  });
});
