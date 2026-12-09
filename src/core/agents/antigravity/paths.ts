import * as os from "node:os";
import * as path from "node:path";

export const ANTIGRAVITY = "antigravity";

/** Antigravity's data home: the setting, else `ANTIGRAVITY_HOME`, else `~/.gemini/antigravity`. */
export function antigravityHome(setting: string | undefined, env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const chosen = setting?.trim() || env.ANTIGRAVITY_HOME?.trim();
  if (!chosen) return path.join(home, ".gemini", "antigravity");
  return chosen.startsWith("~") ? path.join(home, chosen.slice(1)) : path.resolve(chosen);
}

/** The conversations Antigravity has run, one row each, with their workspace and run status. */
export function summariesDb(home: string): string {
  return path.join(home, "conversation_summaries.db");
}

/** The `agy` program, beside the data home in `~/.gemini/bin`, when it is there. */
export function agyBinary(home: string): string {
  const beside = path.join(home, "..", "bin", "agy");
  return beside;
}
