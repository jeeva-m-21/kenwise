#!/usr/bin/env node
import { Command } from 'commander';
import { getRepoStatus, loadLiveCards, runDoctor, runCiCheck } from './commands.js';
import { applyAgentConfigs, removeAgentConfigs, detectAgents, type SupportedAgent } from './adapters.js';
import { createOrientMcpServer, buildSessionInstructions } from '@kenwise/daemon';
import { openDatabase, initDatabase, getRepoDatabasePath, rebuildDatabaseCache, getUserConfigDir, migrateLegacyDataDir } from '@kenwise/core';
import fs from 'node:fs';
import path from 'node:path';
const CONFIG_DIR = getUserConfigDir();

/** Opens this repository's own card cache, restored from the cards on disk. */
async function openRepoDatabase(repoRoot: string) {
  const dbPath = getRepoDatabasePath(CONFIG_DIR, repoRoot);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  const orientDb = openDatabase(dbPath);
  initDatabase(orientDb.raw);
  await rebuildDatabaseCache(orientDb, repoRoot);
  return orientDb;
}

const program = new Command();
program
  .name('kenwise')
  .description('Know the code your AI wrote: your coding agent describes each folder as it works; Kenwise keeps those notes honest')
  .version('0.1.2');

program
  .command('status')
  .description('Show every folder, whether its description is up to date, and what needs a look')
  .option('-d, --depth <n>', 'Folder levels to show', '3')
  .option('--json', 'Print JSON instead of text')
  .action(async (cmdOptions) => {
    const orientDb = await openRepoDatabase(process.cwd());
    const { summary, text } = await getRepoStatus(orientDb, process.cwd(), {
      depth: parseInt(cmdOptions.depth, 10) || 3
    });
    console.log(cmdOptions.json ? JSON.stringify(summary, null, 2) : text);
  });

program
  .command('doctor')
  .description('Check that Kenwise can run in this repository')
  .action(async () => {
    const report = await runDoctor({ repoRoot: process.cwd() });
    console.log(report.ok ? '✓ All checks passed' : '⚠ Some checks failed or need attention');
    for (const c of report.checks) {
      const icon = c.status === 'pass' ? '✓' : c.status === 'warn' ? '⚠' : '✗';
      console.log(`  ${icon} [${c.name}]: ${c.message}`);
    }
    if (!report.ok) process.exit(1);
  });

program
  .command('mcp')
  .description('Run MCP server over stdio for AI coding agents')
  // Off by default: in the benchmark (bench/RESULTS.md) a preloaded map saved nothing on
  // orientation beyond the tools and made single-file lookups about 30% more expensive.
  .option('--preload-map', 'Send the compact map to the agent at session start (in the MCP instructions)')
  .action(async (cmdOptions) => {
    const orientDb = await openRepoDatabase(process.cwd());
    let instructions: string | undefined;
    if (cmdOptions.preloadMap) {
      try {
        instructions = await buildSessionInstructions(orientDb, process.cwd());
      } catch {
        instructions = undefined; // the tools still work without the preloaded map
      }
    }
    const mcp = createOrientMcpServer({
      orientDb,
      repoRoot: process.cwd(),
      instructions
    });
    await mcp.startStdio();
  });

program
  .command('ci')
  .description('Headless CI/CD verification runner for project cards')
  .option('--max-outdated <threshold>', 'Maximum allowed ratio of outdated cards (e.g. 10%)', '15%')
  .option('--disallow-unreported <paths>', 'Comma-separated list of paths that must have fresh cards')
  .option('--format <format>', 'Output format: tap, junit, or json', 'tap')
  .option('--export', 'Also write map.md and context.json into .kenwise/')
  .action(async (cmdOptions) => {
    const orientDb = await openRepoDatabase(process.cwd());

    const disallowList = cmdOptions.disallowUnreported
      ? cmdOptions.disallowUnreported.split(',').map((p: string) => p.trim())
      : undefined;

    const result = runCiCheck(orientDb, {
      maxOutdated: cmdOptions.maxOutdated,
      disallowUnreported: disallowList,
      format: cmdOptions.format,
      exportSnapshots: Boolean(cmdOptions.export),
      cards: await loadLiveCards(orientDb, process.cwd()),
      repoRoot: process.cwd()
    });

    console.log(result.reportOutput);
    if (!result.passed) {
      process.exit(1);
    }
  });

program
  .command('init')
  .description('Install agent adapters and configure MCP for detected coding agents')
  .option('-a, --agent <agents...>', 'Explicit list of agents to configure (claude, cursor, windsurf, copilot, aider)')
  .action(async (cmdOptions) => {
    const cwd = process.cwd();
    let result;
    try {
      result = await applyAgentConfigs(cwd, {
        agents: cmdOptions.agent as SupportedAgent[] | undefined
      });
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
      return;
    }

    if (result.configuredAgents.length === 0) {
      console.log('No supported AI coding agents detected in current workspace.');
      console.log('Detected agents: ' + (detectAgents(cwd).join(', ') || 'none'));
      return;
    }

    console.log('✓ Kenwise is connected');
    console.log(`  Configured agents: ${result.configuredAgents.join(', ')}`);
    console.log(`  Manifest recorded: ${result.manifestPath}`);
    if (result.diffs.length > 0) {
      console.log('\nDiff Preview:');
      for (const d of result.diffs) {
        console.log(d);
      }
    }
  });

program
  .command('remove')
  .description('Cleanly revert all agent adapter modifications to bit-for-bit original state')
  .action(async () => {
    const cwd = process.cwd();
    const result = await removeAgentConfigs(cwd);
    if (result.success) {
      console.log(`✓ ${result.message}`);
    } else {
      console.error(`✗ ${result.message}`);
      process.exit(1);
    }
  });

program
  .command('migrate')
  .description('Move notes from .project/ (Orient, the old name) to .kenwise/')
  .action(() => {
    const result = migrateLegacyDataDir(process.cwd());
    if (result.migrated) {
      console.log(`✓ Moved ${result.from} to ${result.to}`);
      console.log('  Commit the move with git so everyone gets it.');
    } else {
      console.log('Nothing to migrate: there is no .project/cards here, or .kenwise/ already exists.');
    }
  });

program.parse();
