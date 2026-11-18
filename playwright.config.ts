import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: 'http://localhost:4173/dress-me-web/',
    trace: 'retain-on-failure',
    serviceWorkers: 'allow',
  },
  projects: [{ name: 'pixel5', use: { ...devices['Pixel 5'] } }],
  webServer: {
    command: 'npm run build && npm run preview',
    url: 'http://localhost:4173/dress-me-web/',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
