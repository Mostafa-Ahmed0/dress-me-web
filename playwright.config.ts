import { defineConfig, devices } from '@playwright/test';

/** The account tests run on their own build, for a server that does not exist (the tests answer for it). */
export const ACCOUNTS_URL = 'https://accounts.example.test';

// Vite lets only one command run per project; these two build into and serve separate folders.
const server = (port: number, build: string, outDir: string, env: Record<string, string>) => ({
  command: `${build} && npx vite preview --port ${port} --strictPort --outDir ${outDir} --bypass-lock`,
  url: `http://localhost:${port}/dress-me-web/`,
  reuseExistingServer: !process.env.CI,
  timeout: 180_000,
  env,
});

const APP = 'http://localhost:4173/dress-me-web/';
const ACCOUNTS = 'http://localhost:4174/dress-me-web/';
const firefox = { ...devices['Desktop Firefox'], viewport: { width: 360, height: 780 } }; // it has no phone emulation
const OTHER_ENGINES = [
  { name: 'safari', repeatEach: 3, testMatch: 'app.spec.ts', use: { ...devices['iPhone 13'], baseURL: APP } },
  { name: 'safari-accounts', testMatch: 'account.spec.ts', use: { ...devices['iPhone 13'], baseURL: ACCOUNTS } },
  { name: 'firefox', testMatch: 'app.spec.ts', use: { ...firefox, baseURL: APP } },
  { name: 'firefox-accounts', testMatch: 'account.spec.ts', use: { ...firefox, baseURL: ACCOUNTS } },
];

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 2, // one per file; the tests within a file build on each other
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    trace: 'retain-on-failure',
    serviceWorkers: 'allow',
  },
  projects: [
    // BROWSERS=all adds the engines of Safari and Firefox (GitHub runs them; they need `npx playwright install`).
    ...(process.env.BROWSERS === 'all' ? OTHER_ENGINES : []),
    { name: 'pixel5', testMatch: 'app.spec.ts', use: { ...devices['Pixel 5'], baseURL: APP } },
    { name: 'accounts', testMatch: 'account.spec.ts', use: { ...devices['Pixel 5'], baseURL: ACCOUNTS } },
  ],
  webServer: [
    // Without accounts, whatever a local .env file says.
    server(4173, 'npm run build -- --bypass-lock', 'dist', { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' }),
    server(4174, 'npx vite build --outDir dist-accounts --bypass-lock', 'dist-accounts', { VITE_SUPABASE_URL: ACCOUNTS_URL, VITE_SUPABASE_ANON_KEY: 'test-key' }),
  ],
});
