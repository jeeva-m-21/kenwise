import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  expect: {
    timeout: 5000
  },
  fullyParallel: true,
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5180',
    trace: 'on-first-retry',
    screenshot: 'on'
  },
  webServer: {
    // Real daemon + throwaway git repo with agent-written cards (see e2e/serve-fixture.mjs).
    // Requires `pnpm build` (packages) and `vite build` (packages/web/dist) first.
    command: 'node e2e/serve-fixture.mjs',
    url: 'http://127.0.0.1:5180',
    reuseExistingServer: false,
    timeout: 15000
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ]
});
