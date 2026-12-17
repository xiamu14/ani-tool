import { ToolError } from "../shared/errors.ts";

interface PropertySchema {
  readonly enum?: readonly unknown[];
}

export function validateEndpointInput(
  capabilityId: string,
  input: Record<string, unknown>,
  inputSchema?: Record<string, unknown>
): void {
  if (!inputSchema) return;

  const required = Array.isArray(inputSchema.required)
    ? inputSchema.required.filter((k): k is string => typeof k === "string")
    : [];
  const missing = required.filter((key) => !(key in input) || input[key] === undefined);
  if (missing.length > 0) {
    throw new ToolError(
      "INVALID_INPUT",
      `Missing required field(s) for ${capabilityId}: ${missing.join(", ")}`,
      {
        hint: `Required fields: ${required.join(", ")}. Run 'ani describe ${capabilityId}' to inspect the full schema.`,
        details: { missing, required },
      }
    );
  }

  const properties = inputSchema.properties;
  if (!properties || typeof properties !== "object") return;

  for (const [key, rawProp] of Object.entries(properties as Record<string, unknown>)) {
    if (!(key in input) || input[key] === undefined) continue;
    if (!rawProp || typeof rawProp !== "object") continue;
    const prop = rawProp as PropertySchema;
    if (Array.isArray(prop.enum) && prop.enum.length > 0 && !prop.enum.includes(input[key])) {
      throw new ToolError(
        "INVALID_INPUT",
        `Invalid value "${String(input[key])}" for "${key}" in ${capabilityId}`,
        {
          hint: `Allowed values for "${key}": ${prop.enum.map(String).join(", ")}.`,
          details: { field: key, value: input[key], allowed: prop.enum },
        }
      );
    }
  }
}
