import { test, expect, type Page } from '@playwright/test';

// Runs against a real daemon on a fixture repo (see serve-fixture.mjs):
// src/auth = Fresh card, src/billing = card edited afterwards (Outdated),
// docs = no card.

async function openExplorerAt(page: Page, folder: string): Promise<void> {
  await page.goto('/');
  await page.getByTestId('nav-explore').click();
  await page.getByTestId('tree-node-src').click();
  await page.getByTestId(`tree-node-${folder}`).click();
}

test('overview shows real repository numbers', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('overview-screen')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'acme-shop' })).toBeVisible();
  await expect(page.getByTestId('coverage-summary')).toContainText('1 fresh');
  await expect(page.getByTestId('coverage-summary')).toContainText('1 outdated');
  await expect(page.getByTestId('top-folders')).toContainText('docs');
  // Orient's own card store is never part of the map.
  await expect(page.getByTestId('top-folders')).not.toContainText('.project');
});

test('a fresh agent-written card shows its description', async ({ page }) => {
  await openExplorerAt(page, 'src/auth');
  const card = page.getByTestId('card-panel');
  await expect(card).toContainText('Issues and verifies login session tokens');
  await expect(card).toContainText('Fresh');
  await expect(card).toContainText('Claude Code');
  await expect(page.getByTestId('outdated-delta-banner')).toHaveCount(0);
});

test('a card whose files changed is flagged outdated', async ({ page }) => {
  await openExplorerAt(page, 'src/billing');
  await expect(page.getByTestId('card-panel')).toContainText('Charges customers');
  await expect(page.getByTestId('outdated-delta-banner')).toContainText('changed after this card was written');
});

test('an undescribed folder says so instead of inventing content', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('nav-explore').click();
  await page.getByTestId('tree-node-docs').click();
  await expect(page.getByTestId('no-card-panel')).toContainText('not described yet');
});

test('inbox lists the outdated card', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('nav-inbox').click();
  const inbox = page.getByTestId('inbox-screen');
  await expect(inbox).toContainText('Outdated card');
  await expect(inbox).toContainText('src/billing');
});

test('command palette navigates to a real folder', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('command-palette-trigger').click();
  await page.getByTestId('command-palette-input').fill('auth');
  await page.getByTestId('palette-item-src/auth').click();
  await expect(page.getByTestId('card-panel')).toContainText('Issues and verifies login session tokens');
});

test('source preview loads the real file', async ({ page }) => {
  await openExplorerAt(page, 'src/auth');
  await page.getByTestId('tree-node-src/auth/jwt.ts').click();
  await page.getByRole('button', { name: 'View source' }).click();
  await expect(page.getByTestId('code-drawer')).toContainText('export function sign');
});

test('the API rejects requests without the session token', async ({ request }) => {
  const res = await request.get('/api/tree');
  expect(res.status()).toBe(401);
});
