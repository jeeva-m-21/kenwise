import fs from 'node:fs';
import path from 'node:path';
import { classifyNoisePath, isDataPath } from '@kenwise/core';
import { extractTypeScriptFacts } from '@kenwise/extractors';

export interface FileEntry {
  path: string;
  exports: string[];
}

const STOPWORDS = new Set(
  'the and for with that this from into which what where when who how file files folder folders does each are is was its use used using code repo repository should would could find'.split(
    ' '
  )
);
const CODE_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;
// Files worth ranking for a task: source code and config, not images or documentation pages.
const SOURCE_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|kt|rb|php|cs|swift|scala|vue|svelte|sql|prisma|graphql|proto|sh)$/i;
// Tests, stories and type-only files rarely are the answer to "which file does X".
const SECONDARY_FILE = /(\.(test|spec|stories|types|d)\.[a-z]+$)|(\/(__tests__|__mocks__|e2e|tests?)\/)/i;
const MAX_BYTES = 256 * 1024;
const MAX_EXPORTS = 8;

function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** Words of a path, identifier or sentence: camelCase and kebab-case split, lowercased, lightly stemmed. */
export function tokenize(text: string): string[] {
  const words = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w) && !/^\d+$/.test(w))
    .map(stem);
  return [...new Set(words)];
}

/**
 * What is inside the folders: each code file's exported names, read from the
 * working tree and cached by size and modification time. No model involved, so it
 * is always current and costs the agent nothing until it asks.
 */
export class FileIndex {
  private readonly cache = new Map<string, { mtimeMs: number; size: number; exports: string[] }>();

  constructor(private readonly repoRoot: string) {}

  private relevant(files: Iterable<string>): string[] {
    return [...files].filter((f) => !isDataPath(f) && !classifyNoisePath(f));
  }

  private exportsOf(file: string): string[] {
    if (!CODE_FILE.test(file)) return [];
    const full = path.join(this.repoRoot, file);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      return [];
    }
    const hit = this.cache.get(file);
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.exports;
    let exports: string[] = [];
    if (stat.size <= MAX_BYTES) {
      try {
        const facts = extractTypeScriptFacts(fs.readFileSync(full, 'utf8'), file);
        exports = [...new Set(facts.exports.map((e) => e.name).filter((n) => n && n !== 'default'))].slice(0, MAX_EXPORTS);
      } catch {
        exports = [];
      }
    }
    this.cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, exports });
    return exports;
  }

  /** One file with its exported names. */
  entry(file: string): FileEntry {
    return { path: file, exports: this.exportsOf(file) };
  }

  /** Files directly inside a folder (not in its subfolders), with their exported names. */
  folderFiles(files: Iterable<string>, folder: string, limit = 30): FileEntry[] {
    const prefix = folder ? folder + '/' : '';
    return this.relevant(files)
      .filter((f) => f.startsWith(prefix) && !f.slice(prefix.length).includes('/'))
      .sort()
      .slice(0, limit)
      .map((f) => ({ path: f, exports: this.exportsOf(f) }));
  }

  /** Files whose path words and exported names best match a task, weighted by how rare each word is. */
  search(files: Iterable<string>, query: string, limit = 5): FileEntry[] {
    const wanted = tokenize(query);
    if (wanted.length === 0) return [];
    const docs = this.relevant(files).filter((f) => SOURCE_FILE.test(f)).map((f) => {
      const exports = this.exportsOf(f);
      const base = new Set(tokenize(path.basename(f)));
      return { path: f, exports, base, words: new Set([...tokenize(f), ...exports.flatMap(tokenize)]) };
    });
    const df = new Map<string, number>();
    for (const d of docs) for (const w of wanted) if (d.words.has(w)) df.set(w, (df.get(w) ?? 0) + 1);
    const n = docs.length;
    return docs
      .map((d) => {
        let score = 0;
        for (const w of wanted) {
          if (!d.words.has(w)) continue;
          const idf = Math.log(1 + n / (df.get(w) ?? 1));
          score += d.base.has(w) ? idf * 1.5 : idf;
        }
        if (SECONDARY_FILE.test(d.path)) score *= 0.6;
        return { d, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.d.path.localeCompare(b.d.path))
      .slice(0, limit)
      .map(({ d }) => ({ path: d.path, exports: d.exports }));
  }
}
