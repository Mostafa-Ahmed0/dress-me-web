import { defineConfig, devices } from '@playwright/test';

/** The account tests run on their own build, for a server that does not exist (the tests answer for it). */
export const ACCOUNTS_URL = 'https://accounts.example.test';

const server = (port: number, build: string, outDir: string, env: Record<string, string>) => ({
  command: `${build} && npx vite preview --port ${port} --strictPort --outDir ${outDir}`,
  url: `http://localhost:${port}/dress-me-web/`,
  reuseExistingServer: !process.env.CI,
  timeout: 180_000,
  env,
});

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
    { name: 'pixel5', testMatch: 'app.spec.ts', use: { ...devices['Pixel 5'], baseURL: 'http://localhost:4173/dress-me-web/' } },
    { name: 'accounts', testMatch: 'account.spec.ts', use: { ...devices['Pixel 5'], baseURL: 'http://localhost:4174/dress-me-web/' } },
  ],
  webServer: [
    // Without accounts, whatever a local .env file says.
    server(4173, 'npm run build', 'dist', { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' }),
    server(4174, 'npx vite build --outDir dist-accounts', 'dist-accounts', { VITE_SUPABASE_URL: ACCOUNTS_URL, VITE_SUPABASE_ANON_KEY: 'test-key' }),
  ],
});
