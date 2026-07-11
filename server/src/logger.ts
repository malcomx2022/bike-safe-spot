import { env } from './env.js';
import { trace } from '@opentelemetry/api';

// Lightweight structured logger for log aggregation. Emits one JSON object per line
// (msg, level, timestamp, + fields) so a collector (Loki/ELK/Datadog) can ingest it,
// and enriches every line with the active trace/span id when a trace is in progress
// (via @opentelemetry/api — a no-op when tracing is disabled), so logs correlate with
// traces. 'pretty' format is available for local dev.

type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function threshold(): number {
  return ORDER[(env.logLevel as Level)] ?? ORDER.info;
}

// json in production, pretty otherwise, unless LOG_FORMAT overrides. Under test we stay
// silent to keep test output clean (matching the previous requestContext behaviour).
function usePretty(): boolean {
  if (env.logFormat === 'json') return false;
  if (env.logFormat === 'pretty') return true;
  return env.nodeEnv !== 'production';
}

function traceContext(): { trace_id?: string; span_id?: string } {
  const span = trace.getActiveSpan();
  if (!span) return {};
  const ctx = span.spanContext();
  return { trace_id: ctx.traceId, span_id: ctx.spanId };
}

function write(level: Level, msg: string, fields?: Record<string, unknown>): void {
  if (env.nodeEnv === 'test') return;
  if (ORDER[level] < threshold()) return;

  const record = {
    level,
    msg,
    time: new Date().toISOString(),
    ...traceContext(),
    ...fields,
  };

  const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
  if (usePretty()) {
    const extra = fields && Object.keys(fields).length ? ' ' + JSON.stringify(fields) : '';
    stream.write(`${record.time} ${level.toUpperCase()} ${msg}${extra}\n`);
  } else {
    stream.write(JSON.stringify(record) + '\n');
  }
}

export const logger = {
  debug: (msg: string, fields?: Record<string, unknown>) => write('debug', msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => write('info', msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => write('warn', msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => write('error', msg, fields),
};
