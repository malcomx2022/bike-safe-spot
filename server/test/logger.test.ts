import { describe, it, expect, vi, afterEach } from 'vitest';
import * as api from '@opentelemetry/api';
import { logger } from '../src/logger.js';
import { env } from '../src/env.js';

// The logger is silent under NODE_ENV=test; flip it for these assertions and restore after.
const original = { nodeEnv: env.nodeEnv, logLevel: env.logLevel, logFormat: env.logFormat };

function capture(stream: 'stdout' | 'stderr') {
  const lines: string[] = [];
  const spy = vi.spyOn(process[stream], 'write').mockImplementation((chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  });
  return { lines, spy };
}

afterEach(() => {
  env.nodeEnv = original.nodeEnv;
  env.logLevel = original.logLevel;
  env.logFormat = original.logFormat;
  vi.restoreAllMocks();
});

describe('structured logger', () => {
  it('emits one JSON line with level, msg, time and fields on stdout', () => {
    env.nodeEnv = 'production';
    env.logLevel = 'info';
    env.logFormat = 'json';
    const { lines } = capture('stdout');

    logger.info('thing.happened', { count: 3 });

    expect(lines).toHaveLength(1);
    const rec = JSON.parse(lines[0]);
    expect(rec.level).toBe('info');
    expect(rec.msg).toBe('thing.happened');
    expect(rec.count).toBe(3);
    expect(typeof rec.time).toBe('string');
  });

  it('routes warn/error to stderr', () => {
    env.nodeEnv = 'production';
    env.logFormat = 'json';
    const out = capture('stdout');
    const err = capture('stderr');

    logger.error('boom', { code: 'E' });

    expect(out.lines).toHaveLength(0);
    expect(err.lines).toHaveLength(1);
    expect(JSON.parse(err.lines[0]).level).toBe('error');
  });

  it('filters below the configured level', () => {
    env.nodeEnv = 'production';
    env.logFormat = 'json';
    env.logLevel = 'warn';
    const out = capture('stdout');
    const err = capture('stderr');

    logger.info('ignored');
    logger.debug('ignored');
    logger.warn('kept');

    expect(out.lines).toHaveLength(0);
    expect(err.lines).toHaveLength(1);
    expect(JSON.parse(err.lines[0]).msg).toBe('kept');
  });

  it('enriches lines with the active trace/span id', () => {
    env.nodeEnv = 'production';
    env.logFormat = 'json';
    env.logLevel = 'info';
    vi.spyOn(api.trace, 'getActiveSpan').mockReturnValue({
      spanContext: () => ({ traceId: 'trace-abc', spanId: 'span-xyz', traceFlags: 1 }),
    } as unknown as api.Span);
    const { lines } = capture('stdout');

    logger.info('within.span');

    const rec = JSON.parse(lines[0]);
    expect(rec.trace_id).toBe('trace-abc');
    expect(rec.span_id).toBe('span-xyz');
  });

  it('stays silent under NODE_ENV=test', () => {
    env.nodeEnv = 'test';
    const { lines } = capture('stdout');
    logger.info('should-not-appear');
    expect(lines).toHaveLength(0);
  });
});
