import { defineConfig, devices } from '@playwright/test';

// Runs against the built site, with production's headers. Uses the Chrome that's already installed.
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 30_000 },
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'line',
  use: { baseURL: 'http://localhost:4199', channel: 'chrome', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome' }, testMatch: /screens/ },
  ],
  webServer: { command: 'npm run preview -- --port 4199 --strictPort', port: 4199, reuseExistingServer: !process.env.CI },
});
