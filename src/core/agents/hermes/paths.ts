import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const HERMES = "hermes";

/** Hermes's home: the setting, else `HERMES_HOME`, else `~/.hermes`. */
export function hermesHome(setting: string | undefined, env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const chosen = setting?.trim() || env.HERMES_HOME?.trim();
  if (!chosen) return path.join(home, ".hermes");
  return chosen.startsWith("~") ? path.join(home, chosen.slice(1)) : path.resolve(chosen);
}

/** Every session, CLI, desktop and gateway, in one SQLite database. */
export function hermesDb(home: string): string {
  return path.join(home, "state.db");
}

/** The gateway's live sessions: `{ entries: [{ session_id, pid, surface, ... }] }`. */
export function activeSessionsFile(home: string): string {
  return path.join(home, "runtime", "active_sessions.json");
}

/** One profile's store: its database and its live-session list. */
export interface HermesSource {
  db: string;
  active: string;
  /** The profile's name, as its folder is named; undefined for the default profile. */
  profile?: string;
}

/** The default profile's store, then every profile under `profiles/<name>/` that has a database. */
export function hermesSources(home: string): HermesSource[] {
  const sources: HermesSource[] = [{ db: hermesDb(home), active: activeSessionsFile(home) }];
  try {
    for (const entry of fs.readdirSync(path.join(home, "profiles"), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const db = path.join(home, "profiles", entry.name, "state.db");
      if (!fs.existsSync(db)) continue;
      sources.push({ db, active: path.join(home, "profiles", entry.name, "runtime", "active_sessions.json"), profile: entry.name });
    }
  } catch {
    // No profiles: only the default one.
  }
  return sources;
}
