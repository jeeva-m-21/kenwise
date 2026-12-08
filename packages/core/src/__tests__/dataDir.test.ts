import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDataDir, getCardsDir, isDataPath, migrateLegacyDataDir, DATA_DIR_NAME, LEGACY_DATA_DIR_NAME } from '../dataDir.js';

describe('Kenwise data folder (.kenwise, with .project from Orient as a fallback)', () => {
  let repo: string;
  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'kenwise-datadir-'));
  });
  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it('uses .kenwise in a new repository', () => {
    expect(DATA_DIR_NAME).toBe('.kenwise');
    expect(getDataDir(repo)).toBe(path.join(repo, '.kenwise'));
    expect(getCardsDir(repo)).toBe(path.join(repo, '.kenwise', 'cards'));
  });

  it('keeps reading an Orient repository that only has .project/cards', () => {
    fs.mkdirSync(path.join(repo, LEGACY_DATA_DIR_NAME, 'cards'), { recursive: true });
    expect(getCardsDir(repo)).toBe(path.join(repo, '.project', 'cards'));
  });

  it('does not treat an unrelated .project folder as Orient data', () => {
    fs.mkdirSync(path.join(repo, '.project'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.project', 'notes.txt'), 'mine');
    expect(getDataDir(repo)).toBe(path.join(repo, '.kenwise'));
  });

  it('prefers .kenwise once it exists', () => {
    fs.mkdirSync(path.join(repo, '.project', 'cards'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.kenwise', 'cards'), { recursive: true });
    expect(getCardsDir(repo)).toBe(path.join(repo, '.kenwise', 'cards'));
  });

  it('recognizes data paths so they are never mapped or fingerprinted', () => {
    expect(isDataPath('.kenwise')).toBe(true);
    expect(isDataPath('.kenwise/cards/src.json')).toBe(true);
    expect(isDataPath('.project/cards/src.json')).toBe(true);
    expect(isDataPath('src/.kenwise.ts')).toBe(false);
    expect(isDataPath('.kenwisefoo/a')).toBe(false);
  });

  it('migrates .project to .kenwise, keeping every file', () => {
    fs.mkdirSync(path.join(repo, '.project', 'cards'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.project', 'cards', 'src.json'), '{"x":1}');
    fs.writeFileSync(path.join(repo, '.project', 'manifest.json'), '{}');

    const result = migrateLegacyDataDir(repo);

    expect(result).toEqual({ migrated: true, from: path.join(repo, '.project'), to: path.join(repo, '.kenwise') });
    expect(fs.readFileSync(path.join(repo, '.kenwise', 'cards', 'src.json'), 'utf8')).toBe('{"x":1}');
    expect(fs.existsSync(path.join(repo, '.kenwise', 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(repo, '.project'))).toBe(false);
  });

  it('refuses to migrate when there is nothing to move or .kenwise already exists', () => {
    expect(migrateLegacyDataDir(repo).migrated).toBe(false);

    fs.mkdirSync(path.join(repo, '.project', 'cards'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.kenwise'), { recursive: true });
    const result = migrateLegacyDataDir(repo);
    expect(result.migrated).toBe(false);
    expect(fs.existsSync(path.join(repo, '.project', 'cards'))).toBe(true);
  });
});
