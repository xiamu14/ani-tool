import { createMcpClient, type McpClient, type McpServerEntry } from "./client.ts";

export class McpConnectionPool {
  private readonly clients = new Map<string, McpClient>();

  async getOrConnect(
    entry: McpServerEntry,
    headers: Record<string, string> = {}
  ): Promise<McpClient> {
    const existing = this.clients.get(entry.name);
    if (existing) {
      return existing;
    }
    const client = await createMcpClient(entry, headers);
    this.clients.set(entry.name, client);
    return client;
  }

  async disconnect(name: string): Promise<void> {
    const existing = this.clients.get(name);
    if (!existing) return;
    this.clients.delete(name);
    await existing.close();
  }

  async closeAll(): Promise<void> {
    const all = Array.from(this.clients.values());
    this.clients.clear();
    await Promise.allSettled(all.map((c) => c.close()));
  }
}
