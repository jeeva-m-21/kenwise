import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getDataDir, LEGACY_DATA_DIR_NAME } from '@kenwise/core';

/**
 * How an agent should start the Kenwise MCP server, given where this CLI file is.
 * Installed from npm (the file is under node_modules, including npx's cache):
 * `npx -y kenwise mcp`, which survives cache cleanups and upgrades. A source
 * checkout: this exact Node binary and CLI file, so it works without anything on PATH.
 */
export function mcpLaunchFor(binPath: string, nodePath: string): { command: string; args: string[] } {
  if (binPath.split(/[\\/]/).includes('node_modules')) {
    return { command: 'npx', args: ['-y', 'kenwise', 'mcp'] };
  }
  return { command: nodePath, args: [binPath, 'mcp'] };
}

export function orientMcpLaunch(): { command: string; args: string[] } {
  const bin = path.join(import.meta.dirname, 'bin.js');
  return fs.existsSync(bin) ? mcpLaunchFor(bin, process.execPath) : { command: 'npx', args: ['-y', 'kenwise', 'mcp'] };
}

export type SupportedAgent = 'claude' | 'cursor' | 'windsurf' | 'copilot' | 'aider';

export const SUPPORTED_AGENTS: readonly SupportedAgent[] = ['claude', 'cursor', 'windsurf', 'copilot', 'aider'];

const AGENT_ALIASES: Record<string, SupportedAgent> = {
  'claude-code': 'claude',
  claudecode: 'claude',
  'github-copilot': 'copilot'
};

/** Maps user-typed agent names (any case, common aliases) to supported agents; throws on an unknown name. */
export function resolveAgents(names: readonly string[]): SupportedAgent[] {
  const resolved: SupportedAgent[] = [];
  for (const raw of names) {
    const name = raw.trim().toLowerCase();
    const agent = (SUPPORTED_AGENTS as readonly string[]).includes(name)
      ? (name as SupportedAgent)
      : AGENT_ALIASES[name];
    if (!agent) {
      throw new Error(`Unknown agent "${raw}". Supported agents: ${SUPPORTED_AGENTS.join(', ')}.`);
    }
    if (!resolved.includes(agent)) resolved.push(agent);
  }
  return resolved;
}

export interface ConfigModification {
  agent: SupportedAgent;
  relPath: string;
  absPath: string;
  isNew: boolean;
  content: string;
  beforeContent: string | null;
  beforeHash: string | null;
}

export interface ConfigEntryRecord {
  path: string;
  wasCreated: boolean;
  beforeHash: string | null;
  beforeContent: string | null;
  insertedBlockId?: string;
}

export interface ConfigManifest {
  version: 1;
  installedAt: string;
  entries: ConfigEntryRecord[];
}

export interface InitResult {
  success: boolean;
  configuredAgents: SupportedAgent[];
  manifestPath: string;
  diffs: string[];
}

export interface RemoveResult {
  success: boolean;
  revertedEntries: string[];
  message: string;
}

/**
 * Detects installed agents based on files and folders in the workspace.
 */
export function detectAgents(repoRoot: string): SupportedAgent[] {
  const detected: SupportedAgent[] = [];

  // Claude Code
  if (
    fs.existsSync(path.join(repoRoot, '.claude')) ||
    fs.existsSync(path.join(repoRoot, '.claude.json'))
  ) {
    detected.push('claude');
  }

  // Cursor
  if (
    fs.existsSync(path.join(repoRoot, '.cursor')) ||
    fs.existsSync(path.join(repoRoot, '.cursorrules'))
  ) {
    detected.push('cursor');
  }

  // Windsurf
  if (
    fs.existsSync(path.join(repoRoot, '.windsurf')) ||
    fs.existsSync(path.join(repoRoot, '.windsurfrules'))
  ) {
    detected.push('windsurf');
  }

  // Copilot
  if (
    fs.existsSync(path.join(repoRoot, '.github', 'copilot-instructions.md')) ||
    fs.existsSync(path.join(repoRoot, '.github'))
  ) {
    detected.push('copilot');
  }

  // Aider
  if (
    fs.existsSync(path.join(repoRoot, '.aider.conf.yml')) ||
    fs.existsSync(path.join(repoRoot, '.aider'))
  ) {
    detected.push('aider');
  }

  return detected;
}

function hashString(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * Generates configuration modification for a specific agent.
 */
export function generateAgentConfig(agent: SupportedAgent, repoRoot: string): ConfigModification {
  let relPath: string;

  switch (agent) {
    case 'claude':
      relPath = '.mcp.json';
      break;
    case 'cursor':
      relPath = '.cursor/mcp.json';
      break;
    case 'windsurf':
      relPath = '.windsurf/mcp_config.json';
      break;
    case 'copilot':
      relPath = '.github/copilot-instructions.md';
      break;
    case 'aider':
      relPath = '.aider.conf.yml';
      break;
  }

  const absPath = path.join(repoRoot, relPath);
  const exists = fs.existsSync(absPath);
  const beforeContent = exists ? fs.readFileSync(absPath, 'utf8') : null;
  const beforeHash = beforeContent ? hashString(beforeContent) : null;

  let newContent = '';

  if (agent === 'claude' || agent === 'cursor' || agent === 'windsurf') {
    let baseJson: { mcpServers?: Record<string, unknown> } = {};
    if (beforeContent) {
      try {
        baseJson = JSON.parse(beforeContent);
      } catch {
        baseJson = {};
      }
    }
    // Replace an entry written by Orient (Kenwise's old name) so the agent doesn't start two servers.
    const { orient: _legacy, ...otherServers } = baseJson.mcpServers || {};
    void _legacy;
    const mergedJson = {
      ...baseJson,
      mcpServers: {
        ...otherServers,
        kenwise: orientMcpLaunch()
      }
    };
    newContent = JSON.stringify(mergedJson, null, 2) + '\n';
  } else if (agent === 'copilot') {
    const copilotSnippet =
      '\n<!-- KENWISE:START -->\n# Kenwise\nFor questions about how this repo is organized or where an area or feature lives, call the kenwise get_map tool first (pass path to zoom in). To find a specific file or symbol, search directly. After changing code, call report describing each folder you created or changed.\n<!-- KENWISE:END -->\n';
    newContent = beforeContent ? beforeContent + copilotSnippet : copilotSnippet.trimStart();
  } else if (agent === 'aider') {
    const aiderSnippet =
      '\n# Kenwise MCP integration\nread: [AGENTS.md]\n';
    newContent = beforeContent ? beforeContent + aiderSnippet : aiderSnippet.trimStart();
  }

  return {
    agent,
    relPath,
    absPath,
    isNew: !exists,
    content: newContent,
    beforeContent,
    beforeHash
  };
}

/**
 * Formats a visual unified diff preview of configuration changes before applying.
 */
export function previewConfigDiff(mod: ConfigModification): string {
  const lines: string[] = [];
  lines.push(`--- a/${mod.relPath}`);
  lines.push(`+++ b/${mod.relPath}`);

  if (mod.isNew) {
    lines.push('@@ -0,0 +1 @@');
    for (const line of mod.content.split('\n')) {
      if (line) lines.push(`+ ${line}`);
    }
  } else {
    lines.push('@@ -1 +1 @@');
    const oldLines = (mod.beforeContent || '').split('\n');
    const newLines = mod.content.split('\n');
    for (const line of newLines) {
      if (!oldLines.includes(line) && line) {
        lines.push(`+ ${line}`);
      }
    }
  }

  return lines.join('\n');
}

/**
 * Applies configurations for detected (or selected) agents and writes config manifest.
 */
export async function applyAgentConfigs(
  repoRoot: string,
  options: { agents?: SupportedAgent[]; force?: boolean } = {}
): Promise<InitResult> {
  const targetAgents =
    options.agents && options.agents.length > 0 ? resolveAgents(options.agents) : detectAgents(repoRoot);

  const configuredAgents: SupportedAgent[] = [];
  const entries: ConfigEntryRecord[] = [];
  const diffs: string[] = [];

  for (const agent of targetAgents) {
    const mod = generateAgentConfig(agent, repoRoot);
    diffs.push(previewConfigDiff(mod));

    const dir = path.dirname(mod.absPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    fs.writeFileSync(mod.absPath, mod.content, 'utf8');

    entries.push({
      path: mod.relPath,
      wasCreated: mod.isNew,
      beforeHash: mod.beforeHash,
      beforeContent: mod.beforeContent
    });

    configuredAgents.push(agent);
  }

  // Write the install manifest into the data folder (.kenwise, or .project in an Orient repo)
  const projectDir = getDataDir(repoRoot);
  if (!fs.existsSync(projectDir)) {
    fs.mkdirSync(projectDir, { recursive: true });
  }

  const manifestPath = path.join(projectDir, 'manifest.json');
  const manifest: ConfigManifest = {
    version: 1,
    installedAt: new Date().toISOString(),
    entries
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  return {
    success: true,
    configuredAgents,
    manifestPath,
    diffs
  };
}

/**
 * Cleanly removes configurations using manifest and restores bit-for-bit previous file content.
 */
export async function removeAgentConfigs(repoRoot: string): Promise<RemoveResult> {
  const manifestPath = [getDataDir(repoRoot), path.join(repoRoot, LEGACY_DATA_DIR_NAME)]
    .map((dir) => path.join(dir, 'manifest.json'))
    .find((p) => fs.existsSync(p));
  if (!manifestPath) {
    return {
      success: false,
      revertedEntries: [],
      message: 'Nothing to remove: no install manifest in .kenwise/ (or .project/ from Orient)'
    };
  }

  let manifest: ConfigManifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err: unknown) {
    return {
      success: false,
      revertedEntries: [],
      message: `Failed to parse manifest: ${err instanceof Error ? err.message : String(err)}`
    };
  }

  const revertedEntries: string[] = [];

  for (const entry of manifest.entries) {
    const absPath = path.join(repoRoot, entry.path);

    if (entry.wasCreated) {
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
      // Clean up empty directory if applicable
      const parentDir = path.dirname(absPath);
      try {
        if (fs.existsSync(parentDir) && fs.readdirSync(parentDir).length === 0) {
          fs.rmdirSync(parentDir);
        }
      } catch {
        // Ignore
      }
    } else if (entry.beforeContent !== null) {
      // Bit-for-bit restore
      fs.writeFileSync(absPath, entry.beforeContent, 'utf8');
    }

    revertedEntries.push(entry.path);
  }

  // Remove manifest
  try {
    fs.unlinkSync(manifestPath);
  } catch {
    // Ignore
  }

  return {
    success: true,
    revertedEntries,
    message: `Cleanly reverted ${revertedEntries.length} configuration files to bit-for-bit original state.`
  };
}
