import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Folder inside a repository where Kenwise keeps its notes (cards) and install manifest. */
export const DATA_DIR_NAME = '.kenwise';
/** The folder Orient (Kenwise's former name) used. Still read until `kenwise migrate` moves it. */
export const LEGACY_DATA_DIR_NAME = '.project';

/** Per-user folder for the rebuildable SQLite cache and the audit log. */
export function getUserConfigDir(): string {
  return path.join(os.homedir(), '.config', 'kenwise');
}

function isLegacyRepo(repoRoot: string): boolean {
  return (
    !fs.existsSync(path.join(repoRoot, DATA_DIR_NAME)) &&
    fs.existsSync(path.join(repoRoot, LEGACY_DATA_DIR_NAME, 'cards'))
  );
}

/**
 * The data folder for a repository: `.kenwise`, unless the repository was set up
 * by Orient (it has `.project/cards` and no `.kenwise`), in which case `.project`.
 */
export function getDataDir(repoRoot: string): string {
  return path.join(repoRoot, isLegacyRepo(repoRoot) ? LEGACY_DATA_DIR_NAME : DATA_DIR_NAME);
}

export function getCardsDir(repoRoot: string): string {
  return path.join(getDataDir(repoRoot), 'cards');
}

/** True for repo-relative paths inside a Kenwise (or legacy Orient) data folder. */
export function isDataPath(relPath: string): boolean {
  const p = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  return [DATA_DIR_NAME, LEGACY_DATA_DIR_NAME].some((d) => p === d || p.startsWith(`${d}/`));
}

export interface MigrationResult {
  migrated: boolean;
  from: string;
  to: string;
}

/**
 * Moves an Orient `.project` folder to `.kenwise`. Does nothing unless `.project/cards`
 * exists and `.kenwise` does not, so it never merges or overwrites.
 */
export function migrateLegacyDataDir(repoRoot: string): MigrationResult {
  const from = path.join(repoRoot, LEGACY_DATA_DIR_NAME);
  const to = path.join(repoRoot, DATA_DIR_NAME);
  if (!isLegacyRepo(repoRoot)) return { migrated: false, from, to };
  fs.renameSync(from, to);
  return { migrated: true, from, to };
}
