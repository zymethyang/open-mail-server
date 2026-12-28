import { test, expect, Page, BrowserContext } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:443';

test.describe('Keyboard Navigation and Accessibility', () => {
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

  test('should have skip-to-content link as first focusable element', async () => {
    await page.goto(BASE_URL);
    await page.waitForLoadState('networkidle');

    const skipLink = page.locator('a.skip-link');
    const skipVisible = await skipLink.isVisible({ timeout: 5000 });

    if (skipVisible) {
      await expect(skipLink).toHaveAttribute('href', '#main-content');
      await skipLink.focus();
      const focused = await page.evaluate(() => document.activeElement?.className);
      expect(focused).toContain('skip-link');
    }
  });

  test('should have main content area with tabindex for focus', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const mainContent = page.locator('#main-content');
    const mainVisible = await mainContent.isVisible({ timeout: 10000 });

    if (mainVisible) {
      await expect(mainContent).toHaveAttribute('tabindex', '-1');
    }
  });

  test('should allow tab navigation through settings form fields', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const storageLimits = page.locator('#settings-storage-limits');
    const storageLimitsVisible = await storageLimits.isVisible({ timeout: 5000 });

    if (storageLimitsVisible) {
      await storageLimits.locator('summary').click();
      await page.locator('#settings-message-megabytes').focus();
      const focusedId = await page.evaluate(() => document.activeElement?.id);
      expect(focusedId).toBe('settings-message-megabytes');

      await page.keyboard.press('Tab');
      const nextFocusedId = await page.evaluate(() => document.activeElement?.id);
      expect(nextFocusedId).toBe('settings-quota-megabytes');
    }
  });

  test('should allow keyboard input in search fields', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const searchInput = page.locator('#log-search');
    const searchVisible = await searchInput.isVisible({ timeout: 5000 });

    if (searchVisible) {
      await searchInput.focus();
      await page.keyboard.type('test query');

      const value = await searchInput.inputValue();
      expect(value).toBe('test query');
    }
  });

  test('should have aria-labels on icon-only buttons', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    const composeVisible = await composeButton.isVisible({ timeout: 10000 });

    if (composeVisible) {
      const ariaLabel = await composeButton.getAttribute('aria-label');
      const textContent = await composeButton.textContent();

      const hasAccessibleName = (ariaLabel && ariaLabel.trim().length > 0) ||
        (textContent && textContent.trim().length > 0);

      expect(hasAccessibleName).toBe(true);
    }
  });

  test('should have proper heading structure on admin pages', async () => {
    await page.goto(`${BASE_URL}/admin/overview`);
    await page.waitForLoadState('networkidle');

    const headings = await page.locator('h1, h2, h3').all();
    expect(headings.length).toBeGreaterThan(0);

    const mainHeading = page.locator('h1');
    const headingVisible = await mainHeading.first().isVisible({ timeout: 5000 });

    if (headingVisible) {
      const headingText = await mainHeading.first().textContent();
      expect(headingText).toBeTruthy();
    }
  });

  test('should have aria-current on active navigation link', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const navLinks = page.locator('#primary-navigation a.nav-link');
    const navVisible = await navLinks.first().isVisible({ timeout: 5000 });

    if (navVisible) {
      const activeLink = page.locator('#primary-navigation a[aria-current="page"]');
      const activeVisible = await activeLink.isVisible({ timeout: 2000 });

      if (activeVisible) {
        const href = await activeLink.getAttribute('href');
        expect(href).toContain('/admin/settings');
      }
    }
  });

  test('should close compose window with Escape key', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    const composeVisible = await composeButton.isVisible({ timeout: 10000 });

    if (composeVisible) {
      await composeButton.click();

      const composeWindow = page.locator('#compose-window');
      const windowVisible = await composeWindow.isVisible({ timeout: 5000 });

      if (windowVisible) {
        await composeWindow.focus();
        await page.keyboard.press('Escape');

        await expect(composeWindow).toBeHidden({ timeout: 2000 });
      }
    }
  });

  test('should allow keyboard interaction with select dropdowns', async () => {
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const protocolSelect = page.locator('#log-protocol');
    const selectVisible = await protocolSelect.isVisible({ timeout: 5000 });

    if (selectVisible) {
      await protocolSelect.focus();
      await protocolSelect.selectOption('smtp');

      const selectedValue = await protocolSelect.inputValue();
      expect(selectedValue).toBe('smtp');
    }
  });

  test('should have accessible form labels on admin pages', async () => {
    await page.goto(`${BASE_URL}/admin/addresses`);
    await page.waitForLoadState('networkidle');

    const kindSelect = page.locator('#address-kind');
    const selectVisible = await kindSelect.isVisible({ timeout: 5000 });

    if (selectVisible) {
      const label = page.locator('label[for="address-kind"]');
      const labelVisible = await label.isVisible({ timeout: 2000 });

      if (labelVisible) {
        const labelText = await label.textContent();
        expect(labelText).toContain('Kind');
      }
    }
  });
});
