import { execFile } from "node:child_process";
import type { Log } from "../log";
import type { PanelAdapter } from "./panel";

/** Brings a macOS app to the front; false where it cannot be opened. */
function openApp(app: string, log: Log): Promise<boolean> {
  return new Promise((resolve) => {
    if (process.platform !== "darwin") {
      log.info(`${app} runs only on macOS; there is no app to open here.`);
      resolve(false);
      return;
    }
    execFile("open", ["-a", app], { timeout: 10_000 }, (error) => {
      if (error) {
        log.errorOnce(`Opening ${app} failed: ${error.message}`);
        resolve(false);
        return;
      }
      resolve(true);
    });
  });
}

/**
 * An agent that runs in its own desktop app: a card's jump brings the app to
 * the front. It cannot select the conversation inside the app; the app opens
 * where the user left it.
 */
function externalAppPanel(app: string): PanelAdapter {
  return {
    async reveal(_view, log) {
      return (await openApp(app, log)) ? "revealed" : "failed";
    },
    isActive() {
      return false;
    },
    tab() {
      return undefined;
    },
    async rename() {
      return false;
    },
    async resume(_id, log) {
      return openApp(app, log);
    },
  };
}

/** Google Antigravity IDE. */
export const antigravityPanel = externalAppPanel("Antigravity IDE");
/** Nous Research's Hermes Agent. */
export const hermesPanel = externalAppPanel("Hermes Agent");
