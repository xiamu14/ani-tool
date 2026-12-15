import { ToolError } from "../shared/errors.ts";

export interface McpToolSchema {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: Record<string, unknown>;
}

export interface McpServerEntry {
  readonly name: string;
  readonly transport: "stdio" | "http";
  readonly command?: string;
  readonly args?: readonly string[];
  readonly url?: string;
  readonly authRef?: string;
  readonly timeoutMs?: number;
  readonly tools: readonly McpToolSchema[];
  readonly installedAt: string;
}

const DEFAULT_INIT_TIMEOUT_MS = 30_000;
const DEFAULT_CALL_TIMEOUT_MS = 300_000;

interface JsonRpcResponse {
  id?: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

export interface McpClient {
  listTools(): Promise<McpToolSchema[]>;
  callTool(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  close(): Promise<void>;
}

class StdioMcpClient implements McpClient {
  private proc: ReturnType<typeof Bun.spawn> | null = null;
  private nextId = 1;
  private buffer = "";
  private readonly pending = new Map<
    number,
    { resolve: (v: JsonRpcResponse) => void; reject: (e: Error) => void }
  >();

  constructor(
    private readonly command: string,
    private readonly args: readonly string[],
    private readonly env: Record<string, string> = {},
    private readonly defaultCallTimeoutMs = DEFAULT_CALL_TIMEOUT_MS
  ) {}

  async connect(): Promise<void> {
    this.proc = Bun.spawn([this.command, ...this.args], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, ...this.env },
    });
    this.pumpStdout();
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "capability-daemon", version: "0.1.0" },
    });
    this.notify("notifications/initialized", {});
  }

  private pumpStdout(): void {
    const stdout = this.proc?.stdout;
    if (!stdout || typeof stdout === "number") return;
    const reader = stdout.getReader();
    const decoder = new TextDecoder();

    const loop = async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          this.buffer += decoder.decode(value, { stream: true });
          const lines = this.buffer.split(/\r?\n/);
          this.buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            const msg = JSON.parse(line) as JsonRpcResponse;
            if (typeof msg.id === "number") {
              const slot = this.pending.get(msg.id);
              if (slot) {
                this.pending.delete(msg.id);
                slot.resolve(msg);
              }
            }
          }
        }
        if (this.pending.size > 0) {
          const err = new ToolError("PROTOCOL_ERROR", "MCP stdio process exited with pending requests");
          for (const slot of this.pending.values()) {
            slot.reject(err);
          }
          this.pending.clear();
        }
      } catch (err) {
        const failure =
          err instanceof ToolError
            ? err
            : new ToolError("PROTOCOL_ERROR", `MCP stdio stream error: ${String(err)}`, { cause: err });
        for (const slot of this.pending.values()) {
          slot.reject(failure);
        }
        this.pending.clear();
      }
    };
    void loop();
  }

  private notify(method: string, params: Record<string, unknown>): void {
    const stdin = this.proc?.stdin;
    if (!stdin || typeof stdin === "number") return;
    stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  private request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = DEFAULT_INIT_TIMEOUT_MS
  ): Promise<JsonRpcResponse> {
    const stdin = this.proc?.stdin;
    if (!stdin || typeof stdin === "number") {
      return Promise.reject(new ToolError("PROTOCOL_ERROR", "MCP stdio process is not connected"));
    }
    const id = this.nextId++;
    return new Promise<JsonRpcResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ToolError("PROTOCOL_ERROR", `MCP request "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  async listTools(): Promise<McpToolSchema[]> {
    const res = await this.request("tools/list", {});
    if (res.error) {
      throw new ToolError("PROTOCOL_ERROR", res.error.message);
    }
    const tools = (res.result?.tools ?? []) as McpToolSchema[];
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    const res = await this.request(
      "tools/call",
      { name, arguments: args },
      timeoutMs ?? this.defaultCallTimeoutMs
    );
    if (res.error) {
      throw new ToolError("PROTOCOL_ERROR", res.error.message);
    }
    return res.result;
  }

  async close(): Promise<void> {
    if (this.proc) {
      this.proc.kill();
      this.proc = null;
    }
  }
}

class HttpMcpClient implements McpClient {
  private nextId = 1;

  constructor(
    private readonly url: string,
    private readonly headers: Record<string, string> = {},
    private readonly defaultCallTimeoutMs = DEFAULT_CALL_TIMEOUT_MS
  ) {}

  private async request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = DEFAULT_INIT_TIMEOUT_MS
  ): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...this.headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      throw new ToolError("NETWORK_ERROR", `HTTP ${response.status} from MCP server ${this.url}`);
    }
    return (await response.json()) as JsonRpcResponse;
  }

  async listTools(): Promise<McpToolSchema[]> {
    const res = await this.request("tools/list", {});
    if (res.error) {
      throw new ToolError("PROTOCOL_ERROR", res.error.message);
    }
    return (res.result?.tools ?? []) as McpToolSchema[];
  }

  async callTool(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    const res = await this.request(
      "tools/call",
      { name, arguments: args },
      timeoutMs ?? this.defaultCallTimeoutMs
    );
    if (res.error) {
      throw new ToolError("PROTOCOL_ERROR", res.error.message);
    }
    return res.result;
  }

  async close(): Promise<void> {
    // Stateless HTTP transport requires no teardown.
  }
}

export async function createMcpClient(
  entry: McpServerEntry,
  headers: Record<string, string> = {}
): Promise<McpClient> {
  if (entry.transport === "http") {
    if (!entry.url) {
      throw new ToolError("CONFIG_INVALID", `MCP server "${entry.name}" missing url`);
    }
    return new HttpMcpClient(entry.url, headers, entry.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS);
  }
  if (!entry.command) {
    throw new ToolError("CONFIG_INVALID", `MCP server "${entry.name}" missing command`);
  }
  const client = new StdioMcpClient(entry.command, entry.args ?? [], {}, entry.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS);
  await client.connect();
  return client;
}
