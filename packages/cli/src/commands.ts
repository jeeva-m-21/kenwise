import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  listCardRecords,
  rebuildDatabaseCache,
  computeCardFreshness,
  scanGitRepository,
  summarizeRepoMap,
  formatRepoSummary,
  type OrientDatabase,
  type RepoSummary,
  getDataDir
} from '@kenwise/core';
import type { Card } from '@kenwise/schema';

export interface DoctorCheck {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  message: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

/** Reloads cards from the data folder and checks each against the files as they are now. */
export async function loadLiveCards(orientDb: OrientDatabase, repoRoot: string): Promise<Card[]> {
  await rebuildDatabaseCache(orientDb, repoRoot);
  return computeCardFreshness(repoRoot, listCardRecords(orientDb));
}

/** What `kenwise status` prints: every folder, its status and purpose, and what needs a look. */
export async function getRepoStatus(
  orientDb: OrientDatabase,
  repoRoot: string,
  options: { depth?: number } = {}
): Promise<{ summary: RepoSummary; text: string }> {
  const [scan, cards] = await Promise.all([scanGitRepository(repoRoot), loadLiveCards(orientDb, repoRoot)]);
  const summary = summarizeRepoMap(path.basename(path.resolve(repoRoot)), scan.files.keys(), cards, {
    maxDepth: options.depth
  });
  return { summary, text: formatRepoSummary(summary) };
}

const AGENT_CONFIG_FILES = [
  '.mcp.json',
  '.cursor/mcp.json',
  '.windsurf/mcp_config.json', // what `kenwise init` writes for Windsurf
  '.windsurf/mcp.json',
  '.vscode/mcp.json',
  '.codeium/windsurf/mcp_config.json'
];

export async function runDoctor(options: { repoRoot?: string } = {}): Promise<DoctorReport> {
  const repoRoot = options.repoRoot || process.cwd();
  const checks: DoctorCheck[] = [];

  const nodeMajor = parseInt(process.versions.node.split('.')[0] || '0', 10);
  checks.push(
    nodeMajor >= 18
      ? { name: 'node_version', status: 'pass', message: `Node.js v${process.versions.node} supported` }
      : { name: 'node_version', status: 'fail', message: `Node.js v${process.versions.node} is below required v18+` }
  );

  let gitOk = false;
  try {
    const gitVer = execFileSync('git', ['--version'], { encoding: 'utf8' }).trim();
    checks.push({ name: 'git_installed', status: 'pass', message: `${gitVer} detected` });
    gitOk = true;
  } catch {
    checks.push({ name: 'git_installed', status: 'fail', message: 'Git is not found in PATH' });
  }

  if (gitOk) {
    try {
      execFileSync('git', ['rev-parse', '--git-dir'], { cwd: repoRoot, stdio: 'pipe' });
      checks.push({ name: 'git_repo', status: 'pass', message: `${repoRoot} is a git repository` });
    } catch {
      checks.push({
        name: 'git_repo',
        status: 'fail',
        message: `${repoRoot} is not a git repository (Kenwise maps git repositories; run it from the repo root)`
      });
    }
  }

  const configured = AGENT_CONFIG_FILES.filter((rel) => {
    const file = path.join(repoRoot, rel);
    if (!fs.existsSync(file)) return false;
    try {
      return /"(kenwise|orient)"\s*:/.test(fs.readFileSync(file, 'utf8'));
    } catch {
      return false;
    }
  });
  checks.push(
    configured.length > 0
      ? { name: 'agent_config', status: 'pass', message: `Kenwise is configured for agents in ${configured.join(', ')}` }
      : {
          name: 'agent_config',
          status: 'warn',
          message: 'No agent is connected to Kenwise here yet (run `kenwise init --agent claude`)'
        }
  );

  return { ok: !checks.some((c) => c.status === 'fail'), checks };
}

export function exportProjectCards(orientDb: OrientDatabase, format: 'agents-md' | 'json'): string {
  const cards = listCardRecords(orientDb);

  if (format === 'json') {
    return JSON.stringify(cards, null, 2);
  }

  // format === 'agents-md'
  let md = '# Project Map (Kenwise)\n';
  md += '> Verified local-first architecture map for human engineers and AI coding agents.\n\n';

  const rootCard = cards.find((c) => c.level === 'repo');
  if (rootCard) {
    md += '## Repository Overview\n';
    md += `- **Purpose:** ${rootCard.authored.purpose}\n`;
    md += `- **Role:** \`${rootCard.authored.role}\`\n`;
    md += `- **Core Invariant:** ${rootCard.authored.oneThing}\n`;
    md += `- **Why:** ${rootCard.authored.why}\n\n`;

    if (rootCard.authored.conventions.length > 0) {
      md += '### Top Conventions\n';
      for (const conv of rootCard.authored.conventions) {
        md += `- ${conv}\n`;
      }
      md += '\n';
    }

    if (rootCard.authored.doNot.length > 0) {
      md += '### Do Not\n';
      for (const dn of rootCard.authored.doNot) {
        md += `- ${dn}\n`;
      }
      md += '\n';
    }
  }

  const folderCards = cards.filter((c) => c.level === 'folder');
  if (folderCards.length > 0) {
    md += '## Folders & Modules\n';
    for (const fc of folderCards) {
      md += `### \`${fc.path}\`\n`;
      md += `- **Purpose:** ${fc.authored.purpose}\n`;
      md += `- **Status:** \`${fc.state}\`\n`;
      if (fc.authored.conventions.length > 0) {
        md += `- **Conventions:** ${fc.authored.conventions.join('; ')}\n`;
      }
      md += '\n';
    }
  }

  return md;
}

export interface CiOptions {
  maxOutdated?: number | string;
  disallowUnreported?: string[];
  format?: 'tap' | 'junit' | 'json';
  exportSnapshots?: boolean;
  repoRoot?: string;
  /** Cards with live freshness (see loadLiveCards). Defaults to the cached cards. */
  cards?: Card[];
}

export interface CiResult {
  passed: boolean;
  totalCards: number;
  freshCards: number;
  outdatedCards: number;
  driftedCards: number;
  unknownCards: number;
  outdatedPercentage: number;
  disallowedViolations: string[];
  reportOutput: string;
}

export function runCiCheck(orientDb: OrientDatabase, options: CiOptions = {}): CiResult {
  const cards = options.cards ?? listCardRecords(orientDb);
  const totalCards = cards.length;
  const freshCards = cards.filter((c) => c.state === 'Fresh').length;
  const driftedCards = cards.filter((c) => c.state === 'Drifted').length;
  const outdatedCards = cards.filter((c) => c.state === 'Outdated').length;
  const unknownCards = cards.filter((c) => c.state === 'Unknown').length;

  const totalNonFresh = outdatedCards + unknownCards;
  const outdatedPercentage = totalCards > 0 ? (totalNonFresh / totalCards) * 100 : 0;

  // Parse maxOutdated threshold
  let maxThreshold = 15; // default 15%
  if (options.maxOutdated !== undefined) {
    if (typeof options.maxOutdated === 'string') {
      const match = options.maxOutdated.match(/^(\d+(?:\.\d+)?)\s*%?$/);
      if (match && match[1]) {
        maxThreshold = parseFloat(match[1]);
      }
    } else if (typeof options.maxOutdated === 'number') {
      maxThreshold = options.maxOutdated <= 1 ? options.maxOutdated * 100 : options.maxOutdated;
    }
  }

  const thresholdPassed = outdatedPercentage <= maxThreshold;

  // Check disallowed paths
  const disallowedViolations: string[] = [];
  if (options.disallowUnreported && options.disallowUnreported.length > 0) {
    for (const requiredPath of options.disallowUnreported) {
      const found = cards.find((c) => c.path === requiredPath || c.path.startsWith(requiredPath));
      if (!found) {
        disallowedViolations.push(`Path "${requiredPath}" is unmapped in Kenwise cards`);
      } else if (found.state === 'Outdated' || found.state === 'Unknown') {
        disallowedViolations.push(`Path "${requiredPath}" card is currently ${found.state}`);
      }
    }
  }

  const passed = thresholdPassed && disallowedViolations.length === 0;

  // Snapshots go in the data folder so they never overwrite the repository's own files.
  if (options.exportSnapshots === true && options.repoRoot) {
    const projectDir = getDataDir(options.repoRoot);
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'map.md'), exportProjectCards(orientDb, 'agents-md'), 'utf8');
    const contextJsonPath = path.join(projectDir, 'context.json');
    fs.writeFileSync(contextJsonPath, exportProjectCards(orientDb, 'json'), 'utf8');
  }

  // Format reports
  const format = options.format || 'tap';
  let reportOutput = '';

  if (format === 'json') {
    reportOutput = JSON.stringify(
      {
        passed,
        totalCards,
        freshCards,
        outdatedCards,
        driftedCards,
        unknownCards,
        outdatedPercentage,
        maxThreshold,
        disallowedViolations
      },
      null,
      2
    );
  } else if (format === 'junit') {
    reportOutput = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="kenwise-ci">
  <testsuite name="Kenwise note freshness" tests="2" failures="${passed ? 0 : 1}">
    <testcase name="Outdated threshold check (${outdatedPercentage.toFixed(1)}% &lt;= ${maxThreshold.toFixed(1)}%)">
      ${thresholdPassed ? '' : `<failure message="Outdated cards ratio (${outdatedPercentage.toFixed(1)}%) exceeds threshold (${maxThreshold.toFixed(1)}%)" />`}
    </testcase>
    <testcase name="Critical disallowed paths freshness check">
      ${disallowedViolations.length === 0 ? '' : `<failure message="${disallowedViolations.join('; ')}" />`}
    </testcase>
  </testsuite>
</testsuites>`;
  } else {
    // TAP format
    reportOutput = `TAP version 14\n1..2\n`;
    if (thresholdPassed) {
      reportOutput += `ok 1 - Outdated cards within threshold (${outdatedPercentage.toFixed(1)}% <= ${maxThreshold.toFixed(1)}%)\n`;
    } else {
      reportOutput += `not ok 1 - Outdated cards ratio (${outdatedPercentage.toFixed(1)}%) exceeds maximum threshold (${maxThreshold.toFixed(1)}%)\n`;
    }

    if (disallowedViolations.length === 0) {
      reportOutput += `ok 2 - All critical paths verified fresh\n`;
    } else {
      reportOutput += `not ok 2 - Critical path violations: ${disallowedViolations.join('; ')}\n`;
    }
  }

  return {
    passed,
    totalCards,
    freshCards,
    outdatedCards,
    driftedCards,
    unknownCards,
    outdatedPercentage,
    disallowedViolations,
    reportOutput
  };
}
