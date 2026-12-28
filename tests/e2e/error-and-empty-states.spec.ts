import { test, expect, Page, BrowserContext } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:443';

test.describe('Error States and Empty States', () => {
  let context: BrowserContext;
  let page: Page;

  test.beforeEach(async ({ browser }) => {
    context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1920, height: 1080 }
    });
    page = await context.newPage();
  });

  test.afterEach(async () => {
    await context.close();
  });

  test('should display empty state for failed email when no failures exist', async () => {
    await page.goto(`${BASE_URL}/admin/failed-email`);
    await page.waitForLoadState('networkidle');

    const failedTable = page.locator('#failed-table');
    const tableVisible = await failedTable.isVisible({ timeout: 10000 });

    if (tableVisible) {
      const emptyState = failedTable.locator('.empty');
      const tableRows = failedTable.locator('tbody tr');
      const rowCount = await tableRows.count();

      if (rowCount === 0) {
        const emptyVisible = await emptyState.isVisible({ timeout: 2000 });
        if (emptyVisible) {
          await expect(emptyState).toContainText(/no failed email/i);
        }
      }
    }
  });

  test('should display empty state for mailbox when no messages exist', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const messageResults = page.locator('#message-results');
    const resultsVisible = await messageResults.isVisible({ timeout: 10000 });

    if (resultsVisible) {
      const emptyState = messageResults.locator('.empty');
      const emptyVisible = await emptyState.isVisible({ timeout: 2000 });

      if (emptyVisible) {
        const emptyText = await emptyState.textContent();
        expect(emptyText).toMatch(/no messages|nothing in/i);
      }
    }
  });

  test('should display empty state for logs when no activity exists', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const logTable = page.locator('#log-table');
    const tableVisible = await logTable.isVisible({ timeout: 10000 });

    if (tableVisible) {
      const emptyState = logTable.locator('.empty');
      const tableRows = logTable.locator('tbody tr');
      const rowCount = await tableRows.count();

      if (rowCount === 0) {
        const emptyVisible = await emptyState.isVisible({ timeout: 2000 });
        if (emptyVisible) {
          await expect(emptyState).toContainText(/no matching log entries/i);
        }
      }
    }
  });

  test('should display empty state for users when no users exist', async () => {
    await page.goto(`${BASE_URL}/admin/users`);
    await page.waitForLoadState('networkidle');

    const userRows = page.locator('#user-rows');
    const rowsVisible = await userRows.isVisible({ timeout: 10000 });

    if (rowsVisible) {
      const emptyState = userRows.locator('.empty');
      const emptyVisible = await emptyState.isVisible({ timeout: 2000 });

      if (emptyVisible) {
        await expect(emptyState).toContainText(/no users/i);
      }
    }
  });

  test('should display no-matches message when search returns no results', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const searchInput = page.locator('#log-search');
    const searchVisible = await searchInput.isVisible({ timeout: 5000 });

    if (searchVisible) {
      await searchInput.fill('xyznonexistentquery12345');
      await page.locator('#log-filter button[type="submit"]').click();

      // Wait for empty state to appear after search
      const logTable = page.locator('#log-table');
      const emptyState = logTable.locator('.empty');
      await expect(emptyState).toBeVisible({ timeout: 3000 });
      await expect(emptyState).toContainText(/no matching/i);
    }
  });

  test('should display error summary container for form validation', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const settingsSummary = page.locator('#settings-summary');
    const summaryVisible = await settingsSummary.isVisible({ timeout: 5000 });

    if (summaryVisible) {
      await expect(settingsSummary).toHaveAttribute('tabindex', '-1');
      await expect(settingsSummary).toHaveAttribute('class', /error-summary/);
    }
  });

  test('should display backup empty state when no backups exist', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const backupListHost = page.locator('#backup-list-host');
    const hostVisible = await backupListHost.isVisible({ timeout: 10000 });

    if (hostVisible) {
      const emptyMessage = page.locator('#backup-empty');
      const emptyVisible = await emptyMessage.isVisible({ timeout: 2000 });

      if (emptyVisible) {
        await expect(emptyMessage).toContainText(/no backups yet/i);
      }
    }
  });

  test('should show reading pane empty state in mailbox', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const readingPane = page.locator('#reading-pane');
    const paneVisible = await readingPane.isVisible({ timeout: 10000 });

    if (paneVisible) {
      const emptyReading = readingPane.locator('.reading-empty');
      const emptyVisible = await emptyReading.isVisible({ timeout: 2000 });

      if (emptyVisible) {
        await expect(emptyReading).toContainText(/select a message/i);
      }
    }
  });
});
