import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e-public-demo', timeout: 60000, workers: 1, reporter: 'list', outputDir: './test-results/public-demo',
  use: { baseURL: 'http://127.0.0.1:5187', headless: true, acceptDownloads: true, launchOptions: { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' }, viewport: { width: 1440, height: 960 } },
});
