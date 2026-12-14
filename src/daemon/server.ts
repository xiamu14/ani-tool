import { existsSync, rmSync, writeFileSync } from "node:fs";
import { APP_VERSION, loadRuntimeConfig } from "../shared/config.ts";
import { normalizeError, ToolError } from "../shared/errors.ts";
import type { CallOptions, CapabilitySource } from "../shared/types.ts";
import type { DaemonRequest, DaemonResponse } from "./protocol.ts";
import type { AppRuntime } from "./runtime-context.ts";

export interface RunningDaemon {
  readonly socketPath: string;
  stop(): Promise<void>;
}

async function dispatchRpc(runtime: AppRuntime, req: DaemonRequest): Promise<unknown> {
  const params = req.params ?? {};
  switch (req.method) {
    case "ping":
      return { version: APP_VERSION, pid: process.pid };
    case "connector.call":
      return runtime.connectors.call(
        String(params.id ?? ""),
        (params.input as Record<string, unknown> | undefined) ?? {},
        (params.options as CallOptions | undefined) ?? {}
      );
    case "mcp.call":
      return runtime.mcp.call(
        String(params.id ?? ""),
        (params.input as Record<string, unknown> | undefined) ?? {},
        (params.options as CallOptions | undefined) ?? {}
      );
    case "discovery.search":
      return runtime.discovery.search(String(params.query ?? ""), {
        source: params.source as CapabilitySource | undefined,
        limit: typeof params.limit === "number" ? params.limit : undefined,
      });
    case "discovery.describe":
      return runtime.discovery.describe(String(params.id ?? ""));
    case "skill.read":
      return runtime.skills.read(String(params.name ?? ""));
    default:
      throw new ToolError("INVALID_INPUT", `Unknown daemon RPC method: ${req.method}`);
  }
}

export function startDaemonServer(
  runtime: AppRuntime,
  options?: { idleTimeoutMs?: number }
): RunningDaemon {
  const { daemonSocketFile, daemonPidFile } = runtime.paths;
  if (existsSync(daemonSocketFile)) {
    rmSync(daemonSocketFile, { force: true });
  }

  const idleMs =
    options?.idleTimeoutMs ?? loadRuntimeConfig(runtime.paths).daemonIdleSeconds * 1000;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const buffers = new WeakMap<object, string>();

  const server = Bun.listen({
    unix: daemonSocketFile,
    socket: {
      open(socket) {
        buffers.set(socket, "");
        resetIdle();
      },
      async data(socket, raw) {
        resetIdle();
        const prev = buffers.get(socket) ?? "";
        const combined = prev + Buffer.from(raw).toString("utf8");
        const lines = combined.split("\n");
        buffers.set(socket, lines.pop() ?? "");

        for (const line of lines) {
          if (!line.trim()) continue;
          let reqId = "unknown";
          try {
            const req = JSON.parse(line) as DaemonRequest;
            reqId = req.id;
            if (req.method === "shutdown") {
              const res: DaemonResponse = { id: reqId, ok: true, result: { stopping: true } };
              socket.write(`${JSON.stringify(res)}\n`);
              void stop();
              return;
            }
            const result = await dispatchRpc(runtime, req);
            const res: DaemonResponse = { id: reqId, ok: true, result };
            socket.write(`${JSON.stringify(res)}\n`);
          } catch (err) {
            const res: DaemonResponse = { id: reqId, ok: false, error: normalizeError(err) };
            socket.write(`${JSON.stringify(res)}\n`);
          }
        }
      },
      close(socket) {
        buffers.delete(socket);
      },
      error() {
        // Ignore transient client disconnect errors.
      },
    },
  });

  writeFileSync(
    daemonPidFile,
    `${JSON.stringify({ pid: process.pid, version: APP_VERSION })}\n`,
    "utf8"
  );

  async function stop(): Promise<void> {
    if (stopped) return;
    stopped = true;
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    server.stop(true);
    if (existsSync(daemonSocketFile)) rmSync(daemonSocketFile, { force: true });
    if (existsSync(daemonPidFile)) rmSync(daemonPidFile, { force: true });
    await runtime.close();
  }

  function resetIdle(): void {
    if (idleMs <= 0) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      void stop();
    }, idleMs);
  }

  resetIdle();
  return { socketPath: daemonSocketFile, stop };
}
