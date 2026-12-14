import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HttpConnectorSpec } from "../connectors/index.ts";
import type { McpServerEntry } from "../mcp/index.ts";
import type { RuntimePaths } from "../shared/paths.ts";
import { ensureRuntimeDirs } from "../shared/paths.ts";

function toIdentifier(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9_]/g, "_");
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
}

function writeRpcRuntimeHelper(paths: RuntimePaths): void {
  const helperPath = join(paths.sdkDir, "_rpc.ts");
  const content = `// Auto-generated thin RPC client for local daemon. Do not edit manually.
export interface CallOptions {
  profile?: string;
  noCache?: boolean;
  idempotencyKey?: string;
}

export async function invokeCapability<T = unknown>(
  source: "http" | "mcp",
  capabilityId: string,
  input: Record<string, unknown> = {},
  options: CallOptions = {}
): Promise<T> {
  const socketPath = ${JSON.stringify(paths.daemonSocketFile)};
  const payload = JSON.stringify({
    id: crypto.randomUUID(),
    method: source === "http" ? "connector.call" : "mcp.call",
    params: { id: capabilityId, input, options },
  }) + "\\n";

  const responseText = await new Promise<string>((resolve, reject) => {
    let buf = "";
    Bun.connect({
      unix: socketPath,
      socket: {
        open(socket) {
          socket.write(payload);
        },
        data(socket, data) {
          buf += Buffer.from(data).toString("utf8");
          const nl = buf.indexOf("\\n");
          if (nl !== -1) {
            const line = buf.slice(0, nl);
            socket.end();
            resolve(line);
          }
        },
        error(_socket, err) {
          reject(err);
        },
      },
    }).catch(reject);
  });

  const parsed = JSON.parse(responseText) as { ok: boolean; result?: { data: T }; error?: { message: string } };
  if (!parsed.ok) {
    throw new Error(parsed.error?.message ?? "Daemon RPC call failed");
  }
  return parsed.result!.data;
}
`;
  writeFileSync(helperPath, content, "utf8");
}

export function generateConnectorClient(paths: RuntimePaths, spec: HttpConnectorSpec): string {
  ensureRuntimeDirs(paths);
  writeRpcRuntimeHelper(paths);

  const lines: string[] = [
    `// Auto-generated thin client for HTTP connector "${spec.name}".`,
    `import { invokeCapability, type CallOptions } from "../_rpc.ts";`,
    "",
    `export const ${toIdentifier(spec.name)} = {`,
  ];

  for (const ep of Object.values(spec.endpoints)) {
    const fnName = toIdentifier(ep.name);
    lines.push(
      `  /** ${ep.summary.replaceAll("*/", "* /")} */`,
      `  ${fnName}(input: Record<string, unknown> = {}, options?: CallOptions): Promise<unknown> {`,
      `    return invokeCapability("http", ${JSON.stringify(`${spec.name}.${ep.name}`)}, input, options);`,
      `  },`
    );
  }
  lines.push("};", "");

  const filePath = join(paths.connectorSdkDir, `${spec.name}.ts`);
  writeFileSync(filePath, lines.join("\n"), "utf8");
  rebuildSdkBarrel(paths);
  return filePath;
}

export function generateMcpClient(paths: RuntimePaths, entry: McpServerEntry): string {
  ensureRuntimeDirs(paths);
  writeRpcRuntimeHelper(paths);

  const lines: string[] = [
    `// Auto-generated thin client for MCP server "${entry.name}".`,
    `import { invokeCapability, type CallOptions } from "../_rpc.ts";`,
    "",
    `export const ${toIdentifier(entry.name)} = {`,
  ];

  for (const tool of entry.tools) {
    const fnName = toIdentifier(tool.name);
    const desc = (tool.description ?? `${entry.name}.${tool.name}`).replaceAll("*/", "* /");
    lines.push(
      `  /** ${desc} */`,
      `  ${fnName}(args: Record<string, unknown> = {}, options?: CallOptions): Promise<unknown> {`,
      `    return invokeCapability("mcp", ${JSON.stringify(`${entry.name}.${tool.name}`)}, args, options);`,
      `  },`
    );
  }
  lines.push("};", "");

  const filePath = join(paths.mcpSdkDir, `${entry.name}.ts`);
  writeFileSync(filePath, lines.join("\n"), "utf8");
  rebuildSdkBarrel(paths);
  return filePath;
}

export function removeGeneratedClient(
  paths: RuntimePaths,
  kind: "http" | "mcp",
  name: string
): boolean {
  const dir = kind === "http" ? paths.connectorSdkDir : paths.mcpSdkDir;
  const filePath = join(dir, `${name}.ts`);
  if (!existsSync(filePath)) {
    return false;
  }
  rmSync(filePath, { force: true });
  rebuildSdkBarrel(paths);
  return true;
}

export function rebuildSdkBarrel(paths: RuntimePaths): void {
  ensureRuntimeDirs(paths);
  const exports: string[] = ["// Auto-generated barrel index for thin clients."];
  for (const [sub, dir] of [
    ["connectors", paths.connectorSdkDir],
    ["mcp", paths.mcpSdkDir],
  ] as const) {
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts")).sort()) {
      exports.push(`export * from "./${sub}/${file}";`);
    }
  }
  writeFileSync(join(paths.sdkDir, "index.ts"), `${exports.join("\n")}\n`, "utf8");
}
