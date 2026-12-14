import { existsSync } from "node:fs";
import { APP_VERSION } from "../shared/config.ts";
import { ToolError } from "../shared/errors.ts";
import type { RuntimePaths } from "../shared/paths.ts";
import type { DaemonRequest, DaemonResponse } from "./protocol.ts";

export async function sendDaemonRpc<T = unknown>(
  socketPath: string,
  method: string,
  params?: Record<string, unknown>,
  timeoutMs = 15_000
): Promise<T> {
  if (!existsSync(socketPath)) {
    throw new ToolError("DAEMON_UNAVAILABLE", `Daemon socket not found: ${socketPath}`);
  }

  const req: DaemonRequest = {
    id: crypto.randomUUID(),
    method,
    params,
  };
  const payload = `${JSON.stringify(req)}\n`;

  const responseLine = await new Promise<string>((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => {
      reject(new ToolError("DAEMON_UNAVAILABLE", `Daemon RPC "${method}" timed out`));
    }, timeoutMs);

    Bun.connect({
      unix: socketPath,
      socket: {
        open(socket) {
          socket.write(payload);
        },
        data(socket, chunk) {
          buffer += Buffer.from(chunk).toString("utf8");
          const nl = buffer.indexOf("\n");
          if (nl !== -1) {
            clearTimeout(timer);
            const line = buffer.slice(0, nl);
            socket.end();
            resolve(line);
          }
        },
        error(_socket, err) {
          clearTimeout(timer);
          reject(err);
        },
      },
    }).catch((err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const parsed = JSON.parse(responseLine) as DaemonResponse;
  if (!parsed.ok) {
    throw new ToolError(
      parsed.error?.code ?? "INTERNAL_ERROR",
      parsed.error?.message ?? "Daemon RPC error",
      {
        hint: parsed.error?.hint,
        actionRequired: parsed.error?.actionRequired,
        details: parsed.error?.details,
      }
    );
  }
  return parsed.result as T;
}

function isSocketUnavailable(err: unknown): boolean {
  if (err instanceof ToolError && err.code === "DAEMON_UNAVAILABLE") {
    return true;
  }
  const code = typeof err === "object" && err !== null ? (err as { code?: string }).code : undefined;
  return code === "ENOENT" || code === "ECONNREFUSED" || code === "ECONNRESET";
}

export async function pingDaemon(
  paths: RuntimePaths
): Promise<{ version: string; pid: number } | null> {
  try {
    return await sendDaemonRpc<{ version: string; pid: number }>(
      paths.daemonSocketFile,
      "ping",
      {},
      1500
    );
  } catch (err) {
    if (isSocketUnavailable(err)) {
      return null;
    }
    throw err;
  }
}

export async function stopRunningDaemon(paths: RuntimePaths): Promise<boolean> {
  const info = await pingDaemon(paths);
  if (!info) return false;
  try {
    await sendDaemonRpc(paths.daemonSocketFile, "shutdown", {}, 2000);
  } catch (err) {
    if (!isSocketUnavailable(err)) {
      throw err;
    }
  }
  return true;
}

export async function ensureDaemonRunning(paths: RuntimePaths): Promise<boolean> {
  const existing = await pingDaemon(paths);
  if (existing && existing.version === APP_VERSION) {
    return true;
  }
  if (existing && existing.version !== APP_VERSION) {
    await stopRunningDaemon(paths);
  }

  const execArgv = process.argv[1]?.endsWith(".ts")
    ? [process.execPath, "run", process.argv[1], "daemon", "start"]
    : [process.execPath, "daemon", "start"];

  const child = Bun.spawn(execArgv, {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    env: { ...process.env, TOOL_HOME: paths.rootDir },
  });
  child.unref();

  for (let i = 0; i < 30; i += 1) {
    await Bun.sleep(100);
    if (await pingDaemon(paths)) {
      return true;
    }
  }
  return false;
}
