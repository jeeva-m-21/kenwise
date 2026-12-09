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
// Common spellings of the same idea in code, applied after tokenizing.
const ALIASES: Record<string, string> = {
  authentication: 'auth', authenticat: 'auth', authorization: 'auth', configuration: 'config', database: 'db',
  repository: 'repo', message: 'msg', utilities: 'util', utility: 'util', utils: 'util', twofactor: '2fa', mfa: '2fa'
};
// Weight of a word found only in a file's body, not its path or exported names.
const BODY_WEIGHT = 0.35;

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
    .replace(/two[\s_-]?factor/gi, 'twofactor')
    // Names like tRPC or iOS are one word, not "t" + "RPC".
    .replace(/\b([a-z])([A-Z]{2,})\b/g, (w) => w.toLowerCase())
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w) && !/^\d+$/.test(w))
    .map(stem)
    .map((w) => ALIASES[w] ?? w);
  return [...new Set(words)];
}

/**
 * What is inside the folders: each code file's exported names, read from the
 * working tree and cached by size and modification time. No model involved, so it
 * is always current and costs the agent nothing until it asks.
 */
interface Facts {
  mtimeMs: number;
  size: number;
  exports: string[];
  body: Set<string>;
}

const NO_FACTS: Facts = { mtimeMs: 0, size: 0, exports: [], body: new Set() };

/** Does a document word stand for a query word: equal, or one a longer form of the other (implement, implementation). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 5 && long.startsWith(short);
}

function has(words: Set<string>, w: string): boolean {
  if (words.has(w)) return true;
  if (w.length < 5) return false;
  for (const x of words) if (sameWord(x, w)) return true;
  return false;
}

/**
 * What is inside the folders: each code file's exported names, read from the
 * working tree and cached by size and modification time. No model involved, so it
 * is always current and costs the agent nothing until it asks.
 */
export class FileIndex {
  private readonly cache = new Map<string, Facts>();

  constructor(private readonly repoRoot: string) {}

  private relevant(files: Iterable<string>): string[] {
    return [...files].filter((f) => !isDataPath(f) && !classifyNoisePath(f));
  }

  private facts(file: string): Facts {
    if (!SOURCE_FILE.test(file)) return NO_FACTS;
    const full = path.join(this.repoRoot, file);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      return NO_FACTS;
    }
    const hit = this.cache.get(file);
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit;
    let exports: string[] = [];
    let body = new Set<string>();
    if (stat.size <= MAX_BYTES) {
      try {
        const text = fs.readFileSync(full, 'utf8');
        body = new Set(tokenize(text));
        if (CODE_FILE.test(file)) {
          const facts = extractTypeScriptFacts(text, file);
          exports = [...new Set(facts.exports.map((e) => e.name).filter((n) => n && n !== 'default'))].slice(0, MAX_EXPORTS);
        }
      } catch {
        exports = [];
      }
    }
    const entry = { mtimeMs: stat.mtimeMs, size: stat.size, exports, body };
    this.cache.set(file, entry);
    return entry;
  }

  private exportsOf(file: string): string[] {
    return CODE_FILE.test(file) ? this.facts(file).exports : [];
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

  /**
   * Files that best match a task. A query word counts fully in the file name,
   * a little less in the folder path or an exported name, and only a little in the
   * file's body; rarer words count more, and a file has to match several of the
   * task's words to rank high.
   */
  search(files: Iterable<string>, query: string, limit = 5): FileEntry[] {
    const wanted = tokenize(query);
    if (wanted.length === 0) return [];
    const docs = this.relevant(files)
      .filter((f) => SOURCE_FILE.test(f))
      .map((f) => {
        const { exports, body } = this.facts(f);
        return {
          path: f,
          exports,
          base: new Set(tokenize(path.basename(f).replace(/\.[a-z]+$/i, ''))),
          named: new Set([...tokenize(f), ...exports.flatMap(tokenize)]),
          body
        };
      });
    const n = docs.length;
    const df = new Map<string, number>();
    for (const w of wanted) df.set(w, docs.filter((d) => has(d.named, w) || has(d.body, w)).length);
    return docs
      .map((d) => {
        let score = 0;
        let matched = 0;
        let maxScore = 0;
        for (const w of wanted) {
          const idf = Math.log(1 + n / Math.max(1, df.get(w) ?? 1));
          maxScore += idf * 1.5;
          const weight = has(d.base, w) ? 1.5 : has(d.named, w) ? 1 : has(d.body, w) ? BODY_WEIGHT : 0;
          if (weight === 0) continue;
          score += idf * weight;
          if (weight >= 1) matched++;
        }
        if (matched === 0) return { d, score: 0 };
        // Prefer create-team over create-team-groups: a name with fewer unasked-for words.
        const extra = [...d.base].filter((b) => !wanted.some((w) => sameWord(w, b))).length;
        score *= 1 / (1 + 0.04 * extra);
        // How much of the task the name covers, so one rare word alone does not win.
        score *= 0.5 + score / maxScore;
        if (SECONDARY_FILE.test(d.path)) score *= 0.6;
        return { d, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.d.path.localeCompare(b.d.path))
      .slice(0, limit)
      .map(({ d }) => ({ path: d.path, exports: d.exports }));
  }
}
