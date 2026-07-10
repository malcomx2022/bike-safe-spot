import { describe, it, expect, afterEach } from 'vitest';
import { startTracing, stopTracing } from '../src/tracing.js';
import { env, tracingEnabled } from '../src/env.js';

const originalEndpoint = env.otelExporterEndpoint;

afterEach(async () => {
  await stopTracing();
  env.otelExporterEndpoint = originalEndpoint;
});

describe('tracing (opt-in)', () => {
  it('is disabled by default and startTracing is a safe no-op', async () => {
    env.otelExporterEndpoint = '';
    expect(tracingEnabled()).toBe(false);
    // Should resolve without loading the OpenTelemetry SDK or throwing.
    await expect(startTracing()).resolves.toBeUndefined();
    await expect(stopTracing()).resolves.toBeUndefined();
  });

  it('reports enabled when an OTLP endpoint is configured', () => {
    env.otelExporterEndpoint = 'http://collector:4318';
    expect(tracingEnabled()).toBe(true);
  });
});
