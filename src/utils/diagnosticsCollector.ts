import type { DiagnosticLogEntryInput } from '../domain/models/types';
import type { IDiagnosticsAdapter } from '../domain/ports/adapters';

const FLUSH_INTERVAL_MS = 250;
const MAX_QUEUE_SIZE = 200;

function formatArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
  try {
    const json = JSON.stringify(arg);
    return json ? json.slice(0, 400) : String(arg);
  } catch {
    return String(arg);
  }
}

export function attachDiagnosticsCollector(
  adapter: IDiagnosticsAdapter,
  windowMode: 'main' | 'detached',
  initialEnabled: boolean,
): { setEnabled(enabled: boolean): void; log(level: string, source: string, message: string): void; dispose(): void } {
  let enabled = initialEnabled;
  let flushTimer: number | null = null;
  let disposed = false;
  const queue: DiagnosticLogEntryInput[] = [];

  const flush = () => {
    flushTimer = null;
    if (disposed || queue.length === 0) return;
    if (!enabled) {
      queue.length = 0;
      return;
    }
    const batch = queue.splice(0, queue.length);
    void adapter.appendFrontendLog(batch).catch(() => {
      // Never throw from diagnostics reporter
    });
  };

  const enqueue = (level: string, source: string, message: string) => {
    if (!enabled || disposed) return;
    if (queue.length >= MAX_QUEUE_SIZE) {
      queue.shift();
    }
    queue.push({
      level,
      source: `${windowMode}:${source}`,
      message: message.slice(0, 1000),
      timestamp: Date.now(),
    });
    if (flushTimer === null) {
      flushTimer = window.setTimeout(flush, FLUSH_INTERVAL_MS);
    }
  };

  const onWindowError = (event: ErrorEvent) => {
    const msg = event.error instanceof Error
      ? `${event.error.name}: ${event.error.message}`
      : event.message || 'Unknown error';
    enqueue('ERROR', 'window.onerror', msg);
  };

  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    enqueue('ERROR', 'unhandledrejection', formatArg(event.reason));
  };

  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);

  console.error = (...args: unknown[]) => {
    origError(...args);
    enqueue('ERROR', 'console.error', args.map(formatArg).join(' '));
  };

  console.warn = (...args: unknown[]) => {
    origWarn(...args);
    enqueue('WARN', 'console.warn', args.map(formatArg).join(' '));
  };

  window.addEventListener('error', onWindowError);
  window.addEventListener('unhandledrejection', onUnhandledRejection);

  return {
    setEnabled(nextEnabled: boolean) {
      if (enabled === nextEnabled) return;
      enabled = nextEnabled;
      if (!enabled) {
        queue.length = 0;
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
      } else {
        enqueue('INFO', 'collector', '前端日志采集器已激活');
      }
    },
    log(level: string, source: string, message: string) {
      enqueue(level, source, message);
    },
    dispose() {
      disposed = true;
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
      queue.length = 0;
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
      console.error = origError;
      console.warn = origWarn;
    },
  };
}
