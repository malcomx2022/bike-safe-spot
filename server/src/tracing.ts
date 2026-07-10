import { env, tracingEnabled } from './env.js';
import { logger } from './logger.js';

// OpenTelemetry distributed tracing, opt-in via OTEL_EXPORTER_OTLP_ENDPOINT.
// Auto-instruments inbound/outbound HTTP and Express so requests are traced end to
// end (W3C traceparent propagation links spans across services). A no-op when no OTLP
// endpoint is configured, so dev/test/single-node runs are unaffected.
//
// Must run BEFORE Express/HTTP are imported, so index.ts calls startTracing() and only
// then dynamically imports the app. The SDK is loaded lazily here to avoid pulling the
// OpenTelemetry tree into processes that never enable tracing (e.g. the test app).

let sdkRef: { shutdown: () => Promise<void> } | null = null;

export async function startTracing(): Promise<void> {
  if (!tracingEnabled() || sdkRef) return;

  const [
    { NodeSDK },
    { OTLPTraceExporter },
    { HttpInstrumentation },
    { ExpressInstrumentation },
    { resourceFromAttributes },
    { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION },
  ] = await Promise.all([
    import('@opentelemetry/sdk-node'),
    import('@opentelemetry/exporter-trace-otlp-http'),
    import('@opentelemetry/instrumentation-http'),
    import('@opentelemetry/instrumentation-express'),
    import('@opentelemetry/resources'),
    import('@opentelemetry/semantic-conventions'),
  ]);

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: env.otelServiceName,
      [ATTR_SERVICE_VERSION]: env.otelServiceVersion,
    }),
    traceExporter: new OTLPTraceExporter({ url: `${env.otelExporterEndpoint.replace(/\/$/, '')}/v1/traces` }),
    instrumentations: [
      new HttpInstrumentation({
        // Health/readiness/metrics probes would flood the trace store with noise.
        ignoreIncomingRequestHook: (req) => {
          const url = req.url ?? '';
          return url === '/metrics' || url === '/api/health' || url === '/api/ready';
        },
      }),
      new ExpressInstrumentation(),
    ],
  });

  sdk.start();
  sdkRef = sdk;
  logger.info('tracing.started', {
    endpoint: env.otelExporterEndpoint,
    service: env.otelServiceName,
  });
}

export async function stopTracing(): Promise<void> {
  if (!sdkRef) return;
  await sdkRef.shutdown().catch(() => undefined);
  sdkRef = null;
}
