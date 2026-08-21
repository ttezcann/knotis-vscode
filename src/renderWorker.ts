import { spawn } from "child_process";
import type { ChildProcess } from "child_process";
import * as path from "path";
import { logPreview } from "./output";

/**
 * Pool of persistent Zensical render workers (python/render_worker.py), one
 * per (python, siteRoot). The one-shot pipeline paid two Python interpreter
 * cold starts plus a full zensical import per render; a worker pays them once
 * per session. Infrastructure failures (spawn error, crash, timeout,
 * malformed frame) reject with RenderWorkerError so the caller can fall back
 * to the one-shot pipeline; render failures reported by the worker resolve
 * normally as `{ok: false}` payloads.
 */

const READY_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;
const STARTUP_FAILURE_COOLDOWN_MS = 30_000;
const STDERR_TAIL_LIMIT = 4_000;

export class RenderWorkerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenderWorkerError";
  }
}

export interface WorkerRenderPayload {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}

interface PendingJob {
  resolve: (payload: WorkerRenderPayload) => void;
  reject: (error: RenderWorkerError) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function workerScriptPath(): string {
  // Compiled location is <extension>/out/renderWorker.js; the worker ships at
  // <extension>/python/render_worker.py in both dev and packaged layouts.
  return path.join(__dirname, "..", "python", "render_worker.py");
}

class RenderWorker {
  private readonly proc: ChildProcess;
  private readonly pending = new Map<number, PendingJob>();
  private nextId = 1;
  private stdoutBuffer = "";
  private stderrTail = "";
  private ready = false;
  private exited = false;

  constructor(
    readonly key: string,
    python: string,
    siteRoot: string,
    pythonPathEnv: string,
    private readonly onGone: (worker: RenderWorker) => void,
  ) {
    this.proc = spawn(python, [workerScriptPath(), siteRoot], {
      cwd: siteRoot,
      env: {
        ...process.env,
        PYTHONPATH: pythonPathEnv,
      },
    });
    this.proc.stdout?.on("data", (chunk: Buffer | string) => this.onStdout(String(chunk)));
    this.proc.stderr?.on("data", (chunk: Buffer | string) => this.onStderr(String(chunk)));
    this.proc.on("error", (error) => {
      this.fail(`Failed to start render worker (${python}): ${error.message}`);
    });
    this.proc.on("close", (code) => {
      if (this.exited) {
        return;
      }
      const detail = this.stderrTail.trim();
      this.fail(
        `Render worker exited (code ${code ?? "unknown"})${detail ? `:\n${detail}` : ""}`,
      );
    });
  }

  get becameReady(): boolean {
    return this.ready;
  }

  render(docsRelPath: string, markdown: string): Promise<WorkerRenderPayload> {
    if (this.exited) {
      return Promise.reject(new RenderWorkerError("Render worker is not running."));
    }
    const id = this.nextId++;
    // Cold start includes the zensical import (and a possible re-exec), so
    // give the first responses extra headroom.
    const timeoutMs = this.ready ? REQUEST_TIMEOUT_MS : READY_TIMEOUT_MS;
    const promise = new Promise<WorkerRenderPayload>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.fail(`Render worker timed out after ${timeoutMs}ms.`);
        reject(new RenderWorkerError(`Render worker timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
    this.proc.stdin?.write(JSON.stringify({ id, docsRelPath, markdown }) + "\n");
    return promise;
  }

  dispose(): void {
    if (this.exited) {
      return;
    }
    this.exited = true;
    this.rejectAllPending(new RenderWorkerError("Render worker disposed."));
    try {
      this.proc.kill();
    } catch {
      // Already gone.
    }
    this.onGone(this);
  }

  private onStdout(chunk: string): void {
    this.stdoutBuffer += chunk;
    let newlineIndex = this.stdoutBuffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = this.stdoutBuffer.slice(0, newlineIndex).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(newlineIndex + 1);
      if (line) {
        this.onFrame(line);
      }
      newlineIndex = this.stdoutBuffer.indexOf("\n");
    }
  }

  private onFrame(line: string): void {
    let frame: { ready?: boolean; python?: string; id?: number } & WorkerRenderPayload;
    try {
      frame = JSON.parse(line);
    } catch {
      logPreview(`Render worker emitted a malformed frame; restarting. Frame: ${line.slice(0, 200)}`);
      this.fail("Render worker emitted a malformed frame.");
      return;
    }
    if (frame.ready) {
      this.ready = true;
      logPreview(`Render worker ready (${frame.python ?? "unknown python"}) for ${this.key}`);
      return;
    }
    if (typeof frame.id !== "number") {
      return;
    }
    const job = this.pending.get(frame.id);
    if (!job) {
      return;
    }
    this.pending.delete(frame.id);
    clearTimeout(job.timer);
    job.resolve(frame);
  }

  private onStderr(chunk: string): void {
    this.stderrTail = (this.stderrTail + chunk).slice(-STDERR_TAIL_LIMIT);
    for (const line of chunk.split("\n")) {
      if (line.trim()) {
        logPreview(`Render worker stderr: ${line}`);
      }
    }
  }

  private fail(message: string): void {
    if (this.exited) {
      return;
    }
    this.exited = true;
    this.rejectAllPending(new RenderWorkerError(message));
    try {
      this.proc.kill();
    } catch {
      // Already gone.
    }
    this.onGone(this);
  }

  private rejectAllPending(error: RenderWorkerError): void {
    for (const job of this.pending.values()) {
      clearTimeout(job.timer);
      job.reject(error);
    }
    this.pending.clear();
  }
}

const workers = new Map<string, RenderWorker>();
const startupFailures = new Map<string, number>();

export interface WorkerRenderRequest {
  python: string;
  siteRoot: string;
  /** Changes when Python render dependencies change; restarts stale workers. */
  dependencyKey?: string;
  /** PYTHONPATH for the worker process; only evaluated when spawning. */
  pythonPathEnv: () => string;
  docsRelPath: string;
  markdown: string;
}

export function renderWorkerCacheKey(python: string, siteRoot: string, dependencyKey = ""): string {
  return `${python}|${siteRoot}|${dependencyKey}`;
}

function renderWorkerCachePrefix(python: string, siteRoot: string): string {
  return `${python}|${siteRoot}|`;
}

function disposeStaleWorkers(prefix: string, activeKey: string): void {
  for (const [key, worker] of [...workers.entries()]) {
    if (key.startsWith(prefix) && key !== activeKey) {
      worker.dispose();
    }
  }
}

export async function renderViaWorker(request: WorkerRenderRequest): Promise<WorkerRenderPayload> {
  const key = renderWorkerCacheKey(request.python, request.siteRoot, request.dependencyKey);
  disposeStaleWorkers(renderWorkerCachePrefix(request.python, request.siteRoot), key);
  const failedAt = startupFailures.get(key);
  if (failedAt !== undefined) {
    if (Date.now() - failedAt < STARTUP_FAILURE_COOLDOWN_MS) {
      throw new RenderWorkerError("Render worker recently failed to start; in cooldown.");
    }
    startupFailures.delete(key);
  }

  let worker = workers.get(key);
  if (!worker) {
    logPreview(`Starting render worker for ${request.siteRoot} (${request.python})`);
    worker = new RenderWorker(key, request.python, request.siteRoot, request.pythonPathEnv(), (gone) => {
      if (workers.get(key) === gone) {
        workers.delete(key);
      }
    });
    workers.set(key, worker);
  }

  try {
    return await worker.render(request.docsRelPath, request.markdown);
  } catch (error) {
    if (!worker.becameReady) {
      startupFailures.set(key, Date.now());
    }
    worker.dispose();
    throw error;
  }
}

export function disposeRenderWorkers(): void {
  for (const worker of [...workers.values()]) {
    worker.dispose();
  }
  workers.clear();
  startupFailures.clear();
}
