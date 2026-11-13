// Environment access (SPEC §14). Secrets live only here, on the server.

export function env(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`env ${name} is not set`);
  return v;
}

export function envOpt(name: string): string | undefined {
  const v = Deno.env.get(name);
  return v ? v : undefined;
}

export type ServicesMode = "live" | "mock";

/** SERVICES_MODE=mock: no calls to paid or external services (SPEC §15). Unset means live. */
export function servicesMode(): ServicesMode {
  return Deno.env.get("SERVICES_MODE") === "mock" ? "mock" : "live";
}
