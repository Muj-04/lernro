import { defineConfig, devices } from '@playwright/test';

// Signed-in browser checks: a real browser against the app and a real,
// throwaway Supabase on this machine with every migration applied.
//
//   supabase start        (in a scratch folder: see .github/workflows/signed-in.yml)
//   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and
//   SUPABASE_SERVICE_ROLE_KEY set to that Supabase's values
//   npm run test:signed-in
//
// The app runs as the development server here, not as a production build: a
// production build answers 403 to API calls from any origin but the live
// site's (src/lib/accessPolicy.ts), so deleting the account could not be
// checked on localhost. The production build is opened by the signed-out
// checks (playwright.config.ts).
//
// The checks create and delete accounts. They refuse to run against anything
// but a local Supabase (e2e/signed-in/helpers.ts).
const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: './e2e/signed-in',
  timeout: 300_000,
  // One at a time: the flows share one small database and one app server.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-signed-in' }]] : 'list',
  outputDir: 'test-results-signed-in',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    // WebKit is the engine behind Safari, which an app installed on an iPad runs in.
    { name: 'ipad', use: { ...devices['iPad Pro 11 landscape'] } },
  ],
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    // The server's own messages explain a failed step (for example a refused API call).
    stdout: process.env.CI ? 'pipe' : 'ignore',
    stderr: 'pipe',
  },
});
