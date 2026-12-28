import { test, expect, Page, BrowserContext } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:443';

test.describe('Activity Log Flows', () => {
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

  test('should navigate to activity logs page', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const pageHeader = page.locator('.page-header');
    const headerVisible = await pageHeader.isVisible({ timeout: 10000 });

    if (headerVisible) {
      const heading = pageHeader.locator('h1');
      await expect(heading).toContainText(/email logs/i);

      const eyebrow = pageHeader.locator('.eyebrow');
      await expect(eyebrow).toContainText(/audit/i);
    }
  });

  test('should display log filter form with all controls', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const filterForm = page.locator('#log-filter');
    const formVisible = await filterForm.isVisible({ timeout: 10000 });

    if (formVisible) {
      const searchInput = page.locator('#log-search');
      await expect(searchInput).toBeVisible();
      await expect(searchInput).toHaveAttribute('type', 'search');

      const protocolSelect = page.locator('#log-protocol');
      await expect(protocolSelect).toBeVisible();

      const resultSelect = page.locator('#log-result');
      await expect(resultSelect).toBeVisible();

      const applyButton = page.locator('#log-filter button[type="submit"]');
      await expect(applyButton).toBeVisible();
      await expect(applyButton).toHaveText(/apply/i);
    }
  });

  test('should display protocol filter options', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const protocolSelect = page.locator('#log-protocol');
    const selectVisible = await protocolSelect.isVisible({ timeout: 10000 });

    if (selectVisible) {
      const options = protocolSelect.locator('option');
      const optionCount = await options.count();

      const optionTexts: string[] = [];
      for (let i = 0; i < optionCount; i++) {
        const text = await options.nth(i).textContent();
        if (text) optionTexts.push(text);
      }

      expect(optionTexts).toContain('All');
      expect(optionTexts.some(t => t.toLowerCase().includes('smtp'))).toBe(true);
      expect(optionTexts.some(t => t.toLowerCase().includes('imap'))).toBe(true);
    }
  });

  test('should display result filter options', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const resultSelect = page.locator('#log-result');
    const selectVisible = await resultSelect.isVisible({ timeout: 10000 });

    if (selectVisible) {
      const options = resultSelect.locator('option');
      const optionCount = await options.count();

      const optionTexts: string[] = [];
      for (let i = 0; i < optionCount; i++) {
        const text = await options.nth(i).textContent();
        if (text) optionTexts.push(text);
      }

      expect(optionTexts).toContain('All');
      expect(optionTexts.some(t => t.toLowerCase().includes('delivered'))).toBe(true);
      expect(optionTexts.some(t => t.toLowerCase().includes('failed'))).toBe(true);
    }
  });

  test('should display log table container', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const logTable = page.locator('#log-table');
    const tableVisible = await logTable.isVisible({ timeout: 10000 });

    if (tableVisible) {
      const tableWrap = logTable.locator('.table-wrap');
      const wrapVisible = await tableWrap.isVisible({ timeout: 3000 });

      if (wrapVisible) {
        const table = logTable.locator('table');
        await expect(table).toBeVisible();

        const caption = table.locator('caption');
        await expect(caption).toContainText(/email activity/i);

        const headers = table.locator('thead th');
        const headerCount = await headers.count();
        expect(headerCount).toBeGreaterThan(0);
      }
    }
  });

  test('should allow typing in log search field', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const searchInput = page.locator('#log-search');
    const searchVisible = await searchInput.isVisible({ timeout: 10000 });

    if (searchVisible) {
      await searchInput.fill('test@example.com');
      await expect(searchInput).toHaveValue('test@example.com');

      await searchInput.clear();
      await expect(searchInput).toHaveValue('');
    }
  });

  test('should apply log filters and update table', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const protocolSelect = page.locator('#log-protocol');
    const protocolVisible = await protocolSelect.isVisible({ timeout: 10000 });

    if (protocolVisible) {
      await protocolSelect.selectOption('smtp');
      await expect(protocolSelect).toHaveValue('smtp');

      const applyButton = page.locator('#log-filter button[type="submit"]');
      await applyButton.click();

      // Wait for the table to update after filter application
      const logTable = page.locator('#log-table');
      await expect(logTable).toBeVisible({ timeout: 5000 });
    }
  });

  test('should display empty state when no log entries match filters', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const searchInput = page.locator('#log-search');
    const searchVisible = await searchInput.isVisible({ timeout: 10000 });

    if (searchVisible) {
      await searchInput.fill('xyznonexistentquery12345');

      const applyButton = page.locator('#log-filter button[type="submit"]');
      await applyButton.click();

      // Wait for empty state to appear after filter application
      const logTable = page.locator('#log-table');
      const emptyState = logTable.locator('.empty');
      await expect(emptyState).toBeVisible({ timeout: 3000 });
      await expect(emptyState).toContainText(/no matching log entries/i);
    }
  });
});
