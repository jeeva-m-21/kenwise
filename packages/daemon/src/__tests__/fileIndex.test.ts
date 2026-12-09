import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { FileIndex, tokenize } from '../fileIndex.js';

describe('file index (what is inside folders, below the notes)', () => {
  let repo: string;
  const files = [
    'packages/lib/server-only/webhooks/execute-webhook-call.ts',
    'packages/lib/server-only/webhooks/create-webhook.ts',
    'packages/lib/server-only/team/create-team.ts',
    'packages/email/templates/document-completed.tsx',
    'packages/ui/button.tsx',
    'README.md',
    'node_modules/x/index.js'
  ];

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'kenwise-fileindex-'));
    const src: Record<string, string> = {
      'packages/lib/server-only/webhooks/execute-webhook-call.ts':
        'export const executeWebhookCall = async (url: string) => fetchWithTimeout(url);\nexport type WebhookCallResult = {};',
      'packages/lib/server-only/webhooks/create-webhook.ts': 'export async function createWebhook() {}',
      'packages/lib/server-only/team/create-team.ts': 'export const createTeam = () => {};',
      'packages/email/templates/document-completed.tsx': 'export default function DocumentCompletedEmail() {}',
      'packages/ui/button.tsx': 'export const Button = () => null;',
      'README.md': '# readme',
      'node_modules/x/index.js': 'export const noise = 1;'
    };
    for (const [p, c] of Object.entries(src)) {
      fs.mkdirSync(path.dirname(path.join(repo, p)), { recursive: true });
      fs.writeFileSync(path.join(repo, p), c);
    }
  });

  afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

  it('splits camelCase, kebab-case and paths into lightly stemmed words', () => {
    expect(tokenize('executeWebhookCall')).toEqual(['execute', 'webhook', 'call']);
    expect(tokenize('packages/lib/server-only/webhooks/execute-webhook-call.ts')).toEqual(
      expect.arrayContaining(['webhook', 'execute', 'call', 'server'])
    );
    expect(tokenize('Which file sends the webhooks requests?')).toEqual(expect.arrayContaining(['send', 'webhook', 'request']));
    expect(tokenize('the and for')).toEqual([]);
  });

  it('lists the files directly in a folder with their exported names', () => {
    const index = new FileIndex(repo);
    const listing = index.folderFiles(files, 'packages/lib/server-only/webhooks');
    expect(listing).toEqual([
      { path: 'packages/lib/server-only/webhooks/create-webhook.ts', exports: ['createWebhook'] },
      { path: 'packages/lib/server-only/webhooks/execute-webhook-call.ts', exports: ['executeWebhookCall', 'WebhookCallResult'] }
    ]);
  });

  it('ranks files by the words of a task, using names and exports', () => {
    const index = new FileIndex(repo);
    const top = index.search(files, 'execute the outgoing webhook call', 3);
    expect(top[0]?.path).toBe('packages/lib/server-only/webhooks/execute-webhook-call.ts');
    expect(index.search(files, 'email sent when the document is completed', 1)[0]?.path).toBe(
      'packages/email/templates/document-completed.tsx'
    );
    expect(index.search(files, 'zebra giraffe', 3)).toEqual([]);
  });

  it('skips noise such as node_modules', () => {
    const index = new FileIndex(repo);
    expect(index.search(files, 'noise', 5)).toEqual([]);
  });

  it('re-reads a file only when it changes', () => {
    const index = new FileIndex(repo);
    expect(index.folderFiles(files, 'packages/ui')[0]?.exports).toEqual(['Button']);
    const p = path.join(repo, 'packages/ui/button.tsx');
    fs.writeFileSync(p, 'export const Button = () => null;\nexport const IconButton = () => null;');
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(p, later, later);
    expect(index.folderFiles(files, 'packages/ui')[0]?.exports).toEqual(['Button', 'IconButton']);
  });
});
