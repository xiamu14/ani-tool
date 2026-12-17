import type { AppRuntime } from "../daemon/runtime-context.ts";
import { APP_VERSION } from "../shared/config.ts";
import { normalizeError } from "../shared/errors.ts";
import type { CallOptions, CapabilitySource } from "../shared/types.ts";

interface JsonRpcReq {
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const META_TOOLS = [
  {
    name: "search_capabilities",
    description:
      "Search shared skills, installed MCP tools, and registered HTTP API connectors by intent.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Intent or keyword query" },
        source: { type: "string", enum: ["skill", "mcp", "http"] },
        limit: { type: "number" },
      },
      required: ["query"],
    },
  },
  {
    name: "describe_capability",
    description: "Inspect full metadata and input schema for a single capability id.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
  },
  {
    name: "call_capability",
    description:
      "Execute a registered MCP tool or HTTP API connector with managed credentials and response caching.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Capability id (<service>.<operation>)" },
        input: { type: "object" },
        profile: { type: "string" },
        noCache: { type: "boolean" },
        idempotencyKey: { type: "string" },
      },
      required: ["id"],
    },
  },
  {
    name: "load_skill",
    description: "Load the full markdown instructions of a shared skill by name.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    },
  },
];

export async function handleGatewayRequest(
  runtime: AppRuntime,
  req: JsonRpcReq
): Promise<Record<string, unknown> | null> {
  if (req.method === "notifications/initialized") {
    return null;
  }
  if (req.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: req.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "capability-gateway", version: APP_VERSION },
      },
    };
  }
  if (req.method === "tools/list") {
    return { jsonrpc: "2.0", id: req.id, result: { tools: META_TOOLS } };
  }
  if (req.method === "tools/call") {
    const toolName = String(req.params?.name ?? "");
    const args = (req.params?.arguments as Record<string, unknown> | undefined) ?? {};
    try {
      let payload: unknown;
      if (toolName === "search_capabilities") {
        payload = runtime.discovery.search(String(args.query ?? ""), {
          source: args.source as CapabilitySource | undefined,
          limit: typeof args.limit === "number" ? args.limit : undefined,
        });
      } else if (toolName === "describe_capability") {
        payload = runtime.discovery.describeTarget(String(args.id ?? ""));
      } else if (toolName === "load_skill") {
        payload = runtime.skills.read(String(args.name ?? ""));
      } else if (toolName === "call_capability") {
        const id = String(args.id ?? "");
        const cap = runtime.discovery.describe(id);
        const input = (args.input as Record<string, unknown> | undefined) ?? {};
        const options: CallOptions = {
          profile: typeof args.profile === "string" ? args.profile : undefined,
          noCache: Boolean(args.noCache),
          idempotencyKey:
            typeof args.idempotencyKey === "string" ? args.idempotencyKey : undefined,
        };
        payload =
          cap.source === "http"
            ? await runtime.connectors.call(id, input, options)
            : await runtime.mcp.call(id, input, options);
      } else {
        throw new Error(`Unknown gateway tool: ${toolName}`);
      }
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          isError: true,
          content: [{ type: "text", text: JSON.stringify(normalizeError(err)) }],
        },
      };
    }
  }
  return {
    jsonrpc: "2.0",
    id: req.id,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}

export async function runStdioMcpGateway(runtime: AppRuntime): Promise<void> {
  const reader = Bun.stdin.stream().getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const req = JSON.parse(line) as JsonRpcReq;
        const res = await handleGatewayRequest(runtime, req);
        if (res) {
          process.stdout.write(`${JSON.stringify(res)}\n`);
        }
      } catch (err) {
        const errRes = {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: normalizeError(err).message },
        };
        process.stdout.write(`${JSON.stringify(errRes)}\n`);
      }
    }
  }
}
