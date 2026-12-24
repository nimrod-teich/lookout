import { CLAUDE_CODE } from "../../core/agents/claude/provider";
import { CODEX } from "../../core/agents/codex/paths";
import { COPILOT } from "../../core/agents/copilot/paths";
import { ANTIGRAVITY } from "../../core/agents/antigravity/paths";
import { HERMES } from "../../core/agents/hermes/paths";
import { claudePanel } from "./claudePanel";
import { codexPanel } from "./codexPanel";
import { copilotPanel } from "./copilotPanel";
import { antigravityPanel, hermesPanel } from "./externalApps";
import type { PanelAdapter } from "./panel";

const PANELS: Record<string, PanelAdapter> = {
  [CLAUDE_CODE]: claudePanel,
  [CODEX]: codexPanel,
  [COPILOT]: copilotPanel,
  [ANTIGRAVITY]: antigravityPanel,
  [HERMES]: hermesPanel,
};

/** The panel adapter of an agent, for agents that host sessions in an editor panel. */
export function panelAdapter(agent: string): PanelAdapter | undefined {
  return PANELS[agent];
}
