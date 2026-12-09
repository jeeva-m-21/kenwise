import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  getRepoStatus,
  runDoctor,
  exportProjectCards,
  runCiCheck
} from '../commands.js';
import { execSync } from 'node:child_process';
import { generateAgentConfig } from '../adapters.js';
import { openDatabase, initDatabase, upsertCardRecord, type OrientDatabase } from '@kenwise/core';
import { nextjsGoldenCard } from '@kenwise/fixtures';

describe('CLI Commands & Diagnostics (SPRINT-4.5)', () => {
  let tempConfigDir: string;
  let tempRepo: string;
  let orientDb: OrientDatabase;

  beforeEach(() => {
    tempConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orient-cli-cfg-'));
    tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'orient-cli-repo-'));

    const dbPath = path.join(tempConfigDir, 'orient.db');
    orientDb = openDatabase(dbPath);
    initDatabase(orientDb.raw);
    upsertCardRecord(orientDb, {
      ...nextjsGoldenCard,
      path: '',
      level: 'repo'
    });
  });

  afterEach(async () => {
    if (orientDb && orientDb.raw.open) {
      orientDb.raw.close();
    }
    fs.rmSync(tempConfigDir, { recursive: true, force: true });
    fs.rmSync(tempRepo, { recursive: true, force: true });
  });

  it('runs doctor diagnostics for node, git, the repository, and agent setup', async () => {
    execSync('git init -q -b main', { cwd: tempRepo });
    const report = await runDoctor({ repoRoot: tempRepo });
    expect(report.ok).toBe(true);
    const byName = new Map(report.checks.map((c) => [c.name, c]));
    expect(byName.get('node_version')?.status).toBe('pass');
    expect(byName.get('git_repo')?.status).toBe('pass');
    expect(byName.get('agent_config')?.status).toBe('warn');

    fs.writeFileSync(path.join(tempRepo, '.mcp.json'), JSON.stringify({ mcpServers: { kenwise: {} } }));
    const configured = await runDoctor({ repoRoot: tempRepo });
    expect(configured.checks.find((c) => c.name === 'agent_config')?.status).toBe('pass');

    // Configs written by Orient (the old name) still count
    fs.writeFileSync(path.join(tempRepo, '.mcp.json'), JSON.stringify({ mcpServers: { orient: {} } }));
    const legacy = await runDoctor({ repoRoot: tempRepo });
    expect(legacy.checks.find((c) => c.name === 'agent_config')?.status).toBe('pass');
  });

  it('doctor finds the MCP config that init writes, for every agent that has one', async () => {
    for (const agent of ['claude', 'cursor', 'windsurf', 'copilot'] as const) {
      const mod = generateAgentConfig(agent, tempRepo);
      if (!mod.relPath.endsWith('.json')) continue;
      fs.mkdirSync(path.dirname(mod.absPath), { recursive: true });
      fs.writeFileSync(mod.absPath, mod.content);
      const report = await runDoctor({ repoRoot: tempRepo });
      const check = report.checks.find((c) => c.name === 'agent_config');
      expect({ agent, status: check?.status }).toEqual({ agent, status: 'pass' });
      expect(check?.message).toContain(mod.relPath);
      fs.rmSync(mod.absPath);
    }
  });

  it('fails doctor outside a git repository', async () => {
    const report = await runDoctor({ repoRoot: tempRepo });
    expect(report.checks.find((c) => c.name === 'git_repo')?.status).toBe('fail');
    expect(report.ok).toBe(false);
  });

  it('prints a plain-text map of the repository for `orient status`', async () => {
    execSync('git init -q -b main', { cwd: tempRepo });
    fs.mkdirSync(path.join(tempRepo, 'src', 'billing'), { recursive: true });
    fs.writeFileSync(path.join(tempRepo, 'src', 'billing', 'pay.ts'), 'export {};');
    const { text, summary } = await getRepoStatus(orientDb, tempRepo);
    expect(summary.counts.undescribed).toBeGreaterThan(0);
    expect(text).toContain('billing/');
    expect(text).toContain('not described');
  });

  it('exports cards to AGENTS.md markdown and structured JSON formats', () => {
    const mdExport = exportProjectCards(orientDb, 'agents-md');
    expect(mdExport).toContain('# Project Map (Kenwise)');
    expect(mdExport).toContain('Next.js App Router e-commerce web application');

    const jsonExport = exportProjectCards(orientDb, 'json');
    const parsed = JSON.parse(jsonExport);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBeGreaterThan(0);
    expect(parsed[0].level).toBe('repo');
  });

  describe('Headless CI/CD Runner (SPRINT-5.4)', () => {
    it('judges cards by live freshness when given cards checked against the files', () => {
      const result = runCiCheck(orientDb, {
        maxOutdated: '10%',
        format: 'json',
        cards: [{ ...nextjsGoldenCard, path: '', level: 'repo', state: 'Outdated' }]
      });
      expect(result.passed).toBe(false);
      expect(result.outdatedCards).toBe(1);
    });

    it('passes when card freshness is within threshold and critical paths are mapped', () => {
      fs.writeFileSync(path.join(tempRepo, 'AGENTS.md'), '# my own notes');
      const result = runCiCheck(orientDb, {
        maxOutdated: '10%',
        repoRoot: tempRepo,
        exportSnapshots: true,
        format: 'tap'
      });
      expect(fs.readFileSync(path.join(tempRepo, 'AGENTS.md'), 'utf8')).toBe('# my own notes');
      fs.rmSync(path.join(tempRepo, 'AGENTS.md'));

      expect(result.passed).toBe(true);
      expect(result.outdatedPercentage).toBe(0);
      expect(result.reportOutput).toContain('ok 1');

      // Exports go under .kenwise/ and never overwrite the repository's own AGENTS.md
      expect(fs.existsSync(path.join(tempRepo, 'AGENTS.md'))).toBe(false);
      expect(fs.existsSync(path.join(tempRepo, '.kenwise', 'map.md'))).toBe(true);
      expect(fs.existsSync(path.join(tempRepo, '.kenwise', 'context.json'))).toBe(true);
    });

    it('fails when outdated cards exceed the specified threshold', () => {
      // Add outdated card
      upsertCardRecord(orientDb, {
        ...nextjsGoldenCard,
        id: 'card:folder:src/outdated',
        path: 'src/outdated',
        level: 'folder',
        state: 'Outdated'
      });

      // Total cards = 2, Outdated = 1 (50%)
      const result = runCiCheck(orientDb, {
        maxOutdated: '10%',
        format: 'json'
      });

      expect(result.passed).toBe(false);
      expect(result.outdatedPercentage).toBe(50);
      const parsedReport = JSON.parse(result.reportOutput);
      expect(parsedReport.passed).toBe(false);
    });

    it('fails when a path specified in --disallow-unreported is missing or outdated', () => {
      const result = runCiCheck(orientDb, {
        disallowUnreported: ['src/auth', 'src/billing'],
        format: 'junit'
      });

      expect(result.passed).toBe(false);
      expect(result.disallowedViolations.length).toBeGreaterThan(0);
      expect(result.reportOutput).toContain('<failure');
    });
  });
});
