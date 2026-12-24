import * as os from "node:os";
import * as path from "node:path";

export const OPENCODE = "opencode";

/** opencode's data home: the setting, else `XDG_DATA_HOME/opencode`, else `~/.local/share/opencode`. */
export function opencodeHome(setting: string | undefined, env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const chosen = setting?.trim();
  if (chosen) return chosen.startsWith("~") ? path.join(home, chosen.slice(1)) : path.resolve(chosen);
  const data = env.XDG_DATA_HOME?.trim();
  return data ? path.join(data, "opencode") : path.join(home, ".local", "share", "opencode");
}

/** opencode's sessions and messages, in one SQLite database. */
export function opencodeDb(home: string): string {
  return path.join(home, "opencode.db");
}
