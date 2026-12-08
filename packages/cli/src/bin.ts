#!/usr/bin/env node
import { Command } from 'commander';
import { getRepoStatus, loadLiveCards, runDoctor, runCiCheck } from './commands.js';
import { applyAgentConfigs, removeAgentConfigs, detectAgents, type SupportedAgent } from './adapters.js';
import { createOrientMcpServer } from '@orient/daemon';
import { openDatabase, initDatabase, getRepoDatabasePath, rebuildDatabaseCache } from '@orient/core';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CONFIG_DIR = path.join(os.homedir(), '.config', 'orient');

/** Opens this repository's own card cache, restored from .project/cards. */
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
  .name('orient')
  .description('Your coding agent describes each folder as it works; Orient keeps those notes honest')
  .version('0.1.0');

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
  .description('Check that Orient can run in this repository')
  .action(async () => {
    const report = await runDoctor({ repoRoot: process.cwd() });
    console.log(report.ok ? '✓ Orient Doctor: All checks passed' : '⚠ Orient Doctor: Warnings found');
    for (const c of report.checks) {
      const icon = c.status === 'pass' ? '✓' : c.status === 'warn' ? '⚠' : '✗';
      console.log(`  ${icon} [${c.name}]: ${c.message}`);
    }
    if (!report.ok) process.exit(1);
  });

program
  .command('mcp')
  .description('Run MCP server over stdio for AI coding agents')
  .action(async () => {
    const orientDb = await openRepoDatabase(process.cwd());
    const mcp = createOrientMcpServer({
      orientDb,
      repoRoot: process.cwd()
    });
    await mcp.startStdio();
  });

program
  .command('ci')
  .description('Headless CI/CD verification runner for project cards')
  .option('--max-outdated <threshold>', 'Maximum allowed ratio of outdated cards (e.g. 10%)', '15%')
  .option('--disallow-unreported <paths>', 'Comma-separated list of paths that must have fresh cards')
  .option('--format <format>', 'Output format: tap, junit, or json', 'tap')
  .option('--export', 'Also write .project/map.md and .project/context.json')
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
    const result = await applyAgentConfigs(cwd, {
      agents: cmdOptions.agent as SupportedAgent[] | undefined
    });

    if (result.configuredAgents.length === 0) {
      console.log('No supported AI coding agents detected in current workspace.');
      console.log('Detected agents: ' + (detectAgents(cwd).join(', ') || 'none'));
      return;
    }

    console.log('✓ Orient Agent MCP Configuration Initialized');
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

program.parse();
