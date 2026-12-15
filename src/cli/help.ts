import { APP_VERSION } from "../shared/config.ts";

export interface CommandHelp {
  readonly command: string;
  readonly summary: string;
  readonly usage: readonly string[];
  readonly options?: readonly string[];
}

export const TOP_LEVEL_HELP = {
  version: APP_VERSION,
  summary: "Shared capability, credential, cache, and skill manager for multiple AI agents.",
  commands: [
    "setup / init         Install and auto-wire local agents in one step",
    "search <query>       Discover shared skills, MCP tools, and HTTP connectors",
    "describe <id>        Inspect full schema and metadata for a capability",
    "auth <subcmd>        Manage vaulted credentials (set / import / list / delete)",
    "connector <subcmd>   Register, list, describe, call, or remove HTTP connectors",
    "mcp <subcmd>         Install, list, call, or remove MCP servers",
    "gflow <subcmd>       Run gflow CLI commands and RoxyBrowser auth sync",
    "skill <subcmd>       Manage skill sources, cross-agent links, and feedback",
    "sdk-path             Print generated thin client directory for agent scripts",
    "cache clear          Clear cached responses (all or --service <name>)",
    "daemon <subcmd>      Manage lazy background daemon (start / stop / status)",
    "serve --mcp          Run single-entry 4-tool MCP gateway on stdio",
    "unlink / uninstall   Cleanly revert agent integrations or uninstall",
  ],
  hint: "Run 'ani <command> --help' or 'ani help <command>' for detailed usage.",
};

const SETUP_HELP: CommandHelp = {
  command: "ani setup | init",
  summary: "Initialize ~/.ani-tool, optionally install the ani binary, and link local agents.",
  usage: ["ani setup [--binary <path>] [--agents claude,agy,codex,cursor] [--no-init]"],
  options: [
    "--binary <path>    Install compiled ani binary to ~/.local/bin/ani",
    "--agents <list>    Comma-separated list of agent targets to link",
    "--no-init          Skip linking local agent integrations",
  ],
};

export const COMMAND_HELP: Record<string, CommandHelp> = {
  setup: SETUP_HELP,
  init: SETUP_HELP,
  search: {
    command: "ani search",
    summary: "Search across shared skills, HTTP connectors, and MCP tools.",
    usage: ["ani search [query] [--source skill|connector|mcp] [--limit <n>]"],
    options: [
      "--source <type>    Filter by capability source (skill, connector, mcp)",
      "--limit <n>        Maximum number of results to return",
    ],
  },
  describe: {
    command: "ani describe",
    summary: "Inspect full schema and metadata for a single capability.",
    usage: ["ani describe <id>"],
  },
  auth: {
    command: "ani auth",
    summary: "Manage vaulted credentials and injection rules.",
    usage: [
      "ani auth list",
      "ani auth set <service> --secret <value> [--inject bearer|header:X-API-Key={secret}|query:key] [--profile default]",
      "ani auth import <service> --from-env <path>:<ENV_KEY> [--inject ...] [--profile default]",
      "ani auth delete <service> [--profile default]",
    ],
  },
  connector: {
    command: "ani connector",
    summary: "Register, list, describe, call, or remove HTTP connectors.",
    usage: [
      "ani connector register <spec.yaml|spec.json>",
      "ani connector list",
      "ani connector describe <name>",
      "ani connector call <name>.<endpoint> [--json '{...}'] [--profile default] [--no-cache] [--idempotency-key <k>]",
      "ani connector remove <name> [--purge-auth]",
    ],
  },
  mcp: {
    command: "ani mcp",
    summary: "Install, list, call, or remove MCP servers.",
    usage: [
      "ani mcp install <name> --url <http-url> [--auth vault:<svc>] [--timeout <ms>] [--skip-introspect]",
      "ani mcp install <name> --command <bin> [--args '[\"...\"]'] [--timeout <ms>] [--skip-introspect]",
      "ani mcp list",
      "ani mcp call <server>.<tool> [--json '{...}'] [--profile default] [--timeout <ms>]",
      "ani mcp remove <name> [--purge-auth]",
    ],
  },
  gflow: {
    command: "ani gflow",
    summary: "Run gflow CLI commands and manage RoxyBrowser auth sync.",
    usage: [
      "ani gflow auth login --from roxyChrome [--dir-id <id> | --name <window>] [--workspace-id <id>] [--ws <wsUrl>] [--profile default] [--open] [--dump <file>] [--verify] [--no-default] [--env-file .env]",
      "ani gflow auth login --from-file <cookies.json> [--profile default] [--verify] [--no-default]",
      "ani gflow auth switch <profile> [--from roxyChrome ...] [--from-file <cookies.json>]",
      "ani gflow auth use <profile>",
      "ani gflow auth open [--dir-id <id> | --name <window>] [--workspace-id <id>] [--env-file .env]",
      "ani gflow auth logout [--profile <name>]",
      "ani gflow auth status [--profile <name>]",
      "ani gflow auth list",
      "ani gflow auth export --profile <name> --out <cookies.json>",
      "ani gflow auth roxy-list [--workspace-id <id>] [--env-file .env]",
      "ani gflow roxy-open [--dir-id <id> | --name <window>] [--workspace-id <id>] [--env-file .env]",
      "ani gflow <any-gflow-command> [args...] [--sync-roxy]",
    ],
  },
  skill: {
    command: "ani skill",
    summary: "Manage skill sources, cross-agent links, and feedback.",
    usage: [
      "ani skill list",
      "ani skill read <name>",
      "ani skill source add <dir> [--name <alias>] [--mode link|managed] [--exclude-agents a,b]",
      "ani skill remove <sourceName>",
      "ani skill link [--target claude,agy,codex,cursor]",
      "ani skill unlink",
      "ani skill feedback <name> --outcome success|fail|correction --note <text> [--agent <id>]",
      "ani skill feedback-list [name]",
    ],
  },
  "sdk-path": {
    command: "ani sdk-path",
    summary: "Print generated thin client directories for agent scripts.",
    usage: ["ani sdk-path"],
  },
  cache: {
    command: "ani cache",
    summary: "Manage cached connector and MCP responses.",
    usage: ["ani cache clear [--service <name>]"],
  },
  daemon: {
    command: "ani daemon",
    summary: "Manage the lazy background daemon.",
    usage: ["ani daemon status", "ani daemon start", "ani daemon stop"],
  },
  serve: {
    command: "ani serve",
    summary: "Run the single-entry 4-tool MCP gateway on stdio.",
    usage: ["ani serve --mcp"],
  },
  unlink: {
    command: "ani unlink",
    summary: "Revert all agent skill symlinks and managed prompt projections.",
    usage: ["ani unlink"],
  },
  uninstall: {
    command: "ani uninstall",
    summary: "Revert agent integrations, stop daemon, and remove the ani binary.",
    usage: [
      "ani uninstall --confirm",
      "ani uninstall --purge-all --confirm",
    ],
    options: [
      "--confirm      Required safety flag to execute uninstallation",
      "--purge-all    Also permanently delete ~/.ani-tool and vaulted credentials",
    ],
  },
};

export function getCommandHelp(command: string): CommandHelp | undefined {
  return COMMAND_HELP[command];
}
