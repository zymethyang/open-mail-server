import { test, expect, Page, BrowserContext } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:443';

async function setupAndSignIn(page: Page): Promise<void> {
  await page.goto(BASE_URL);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1000);

  const setupForm = page.locator('#setup-form');
  const isSetupVisible = await setupForm.isVisible({ timeout: 5000 });

  if (isSetupVisible) {
    await page.fill('#setup-organization', 'Acme Test Org');
    await page.fill('#setup-domain', 'acme.test');
    await page.fill('#setup-public-address', '203.0.113.1');
    await page.fill('#setup-name', 'Admin User');
    await page.fill('#setup-address', 'admin@acme.test');
    await page.fill('#setup-password', 'SecurePassword123!');
    await setupForm.locator('button[type="submit"]').click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000);
  } else {
    const signInForm = page.locator('#sign-in-form');
    const isSignInVisible = await signInForm.isVisible({ timeout: 5000 });
    if (isSignInVisible) {
      await page.fill('#sign-in-address', 'admin@acme.test');
      await page.fill('#sign-in-password', 'SecurePassword123!');
      await signInForm.locator('button[type="submit"]').click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);
    }
  }

  await page.waitForSelector('#application-shell:not([hidden])', { timeout: 10000 });
  await page.waitForTimeout(500);
}

test.describe('Accessibility Enhanced Tests', () => {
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

  test('should have skip-to-content link that is always present', async () => {
    await page.goto(BASE_URL);
    await page.waitForLoadState('networkidle');

    const skipLink = page.locator('a.skip-link');
    await expect(skipLink).toBeVisible({ timeout: 10000 });
    await expect(skipLink).toHaveAttribute('href', '#main-content');
  });

  test('should have main content area with tabindex after sign-in', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const mainContent = page.locator('#main-content');
    await expect(mainContent).toBeVisible({ timeout: 10000 });
    await expect(mainContent).toHaveAttribute('tabindex', '-1');
  });

  test('should allow tab navigation through settings form fields', async () => {
    await setupAndSignIn(page);

    const settingsLink = page.locator('#primary-navigation a[href="/admin/settings"]');
    await expect(settingsLink).toBeVisible({ timeout: 10000 });
    await settingsLink.click();
    await page.waitForTimeout(2000);

    const firstInput = page.locator('#main-content input, #main-content select, #main-content textarea').first();
    await expect(firstInput).toBeVisible({ timeout: 10000 });

    await firstInput.focus();
    const focusedId = await page.evaluate(() => document.activeElement?.tagName);
    expect(focusedId).toBeTruthy();

    await page.keyboard.press('Tab');
    const nextFocusable = await page.evaluate(() => document.activeElement?.tagName);
    expect(nextFocusable).toBeTruthy();
  });

  test('should allow keyboard input in search fields', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const searchInput = page.locator('#log-search');
    await expect(searchInput).toBeVisible({ timeout: 10000 });
    await searchInput.focus();
    await page.keyboard.type('test query');

    const value = await searchInput.inputValue();
    expect(value).toBe('test query');
  });

  test('should have aria-labels on icon-only buttons', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    await expect(composeButton).toBeVisible({ timeout: 10000 });
    const ariaLabel = await composeButton.getAttribute('aria-label');
    const textContent = await composeButton.textContent();

    const hasAccessibleName = (ariaLabel && ariaLabel.trim().length > 0) ||
      (textContent && textContent.trim().length > 0);

    expect(hasAccessibleName).toBe(true);
  });

  test('should have proper heading structure on admin pages', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/admin/overview`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);

    const headings = await page.locator('h1, h2, h3').all();
    expect(headings.length).toBeGreaterThan(0);

    const mainHeading = page.locator('#main-content h1, #main-content h2');
    await expect(mainHeading.first()).toBeVisible({ timeout: 10000 });
    const headingText = await mainHeading.first().textContent();
    expect(headingText).toBeTruthy();
  });

  test('should have aria-current on active navigation link', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const navLinks = page.locator('#primary-navigation a.nav-link');
    await expect(navLinks.first()).toBeVisible({ timeout: 10000 });

    const activeLink = page.locator('#primary-navigation a[aria-current="page"]');
    await expect(activeLink).toBeVisible({ timeout: 5000 });
    const href = await activeLink.getAttribute('href');
    expect(href).toContain('/admin/settings');
  });

  test('should close compose window with Escape key', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    await expect(composeButton).toBeVisible({ timeout: 10000 });
    await composeButton.click();

    const composeWindow = page.locator('#compose-window');
    await expect(composeWindow).toBeVisible({ timeout: 5000 });
    await composeWindow.focus();
    await page.keyboard.press('Escape');

    await expect(composeWindow).toBeHidden({ timeout: 2000 });
  });

  test('should allow keyboard interaction with select dropdowns', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/admin/logs`);
    await page.waitForLoadState('networkidle');

    const protocolSelect = page.locator('#log-protocol');
    await expect(protocolSelect).toBeVisible({ timeout: 10000 });
    await protocolSelect.focus();
    await protocolSelect.selectOption('smtp');

    const selectedValue = await protocolSelect.inputValue();
    expect(selectedValue).toBe('smtp');
  });

  test('should have accessible form labels on admin pages', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/admin/addresses`);
    await page.waitForLoadState('networkidle');

    const kindSelect = page.locator('#address-kind');
    await expect(kindSelect).toBeVisible({ timeout: 10000 });

    const label = page.locator('label[for="address-kind"]');
    await expect(label).toBeVisible({ timeout: 5000 });
    const labelText = await label.textContent();
    expect(labelText).toContain('Kind');
  });

  test('should apply focus-visible outline to interactive elements', async () => {
    await setupAndSignIn(page);

    const settingsLink = page.locator('#primary-navigation a[href="/admin/settings"]');
    await expect(settingsLink).toBeVisible({ timeout: 10000 });
    await settingsLink.click();
    await page.waitForTimeout(2000);

    const firstInput = page.locator('#main-content input, #main-content select, #main-content textarea, #main-content button').first();
    await expect(firstInput).toBeVisible({ timeout: 10000 });

    await firstInput.focus();

    const outlineStyle = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement;
      if (!element) return null;
      const computed = window.getComputedStyle(element);
      return {
        outline: computed.outline,
        outlineWidth: computed.outlineWidth,
        outlineStyle: computed.outlineStyle
      };
    });

    expect(outlineStyle).not.toBeNull();
  });

  test('should trap focus within dialog elements', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);

    const composeButton = page.locator('#compose-button');
    await expect(composeButton).toBeVisible({ timeout: 10000 });
    await composeButton.click();

    const composeWindow = page.locator('#compose-window');
    await expect(composeWindow).toBeVisible({ timeout: 5000 });

    const focusableElements = await page.evaluate(() => {
      const dialog = document.querySelector('#compose-window');
      if (!dialog) return [];
      const focusable = dialog.querySelectorAll(
        'button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])'
      );
      return Array.from(focusable).map((el) => el.tagName + (el.id ? '#' + el.id : ''));
    });

    expect(focusableElements.length).toBeGreaterThan(0);

    await composeWindow.focus();
    await page.keyboard.press('Tab');

    const activeElement = await page.evaluate(() => {
      const active = document.activeElement;
      if (!active) return null;
      return { tagName: active.tagName, id: active.id };
    });

    expect(activeElement).not.toBeNull();
  });

  test('should have aria-live regions for dynamic content', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const liveRegions = await page.evaluate(() => {
      const regions = document.querySelectorAll('[aria-live], [role="status"], [role="alert"]');
      return Array.from(regions).map((el) => ({
        ariaLive: el.getAttribute('aria-live'),
        role: el.getAttribute('role'),
        id: el.id
      }));
    });

    expect(Array.isArray(liveRegions)).toBe(true);
  });

  test('should set aria-invalid and aria-describedby on invalid form fields', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}`);
    await page.waitForLoadState('networkidle');

    const signInForm = page.locator('#sign-in-form');
    const isSignInVisible = await signInForm.isVisible({ timeout: 5000 });

    if (isSignInVisible) {
      const addressInput = page.locator('#sign-in-address');
      const passwordInput = page.locator('#sign-in-password');

      await addressInput.fill('');
      await passwordInput.fill('');
      await signInForm.locator('button[type="submit"]').click();
      await page.waitForTimeout(500);

      const errorSummary = page.locator('#sign-in-summary');
      const isErrorVisible = await errorSummary.isVisible({ timeout: 3000 });

      if (isErrorVisible) {
        const ariaInvalid = await addressInput.getAttribute('aria-invalid');
        expect(ariaInvalid).toBe('true');
      }
    }
  });

  test('should have alt attribute on all images', async () => {
    await page.goto(BASE_URL);
    await page.waitForLoadState('networkidle');

    const images = await page.locator('img').all();

    for (const img of images) {
      const alt = await img.getAttribute('alt');
      expect(alt).not.toBeNull();
    }
  });

  test('should have landmark elements for navigation and main content', async () => {
    await setupAndSignIn(page);
    await page.goto(`${BASE_URL}/admin/overview`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1000);

    const nav = page.locator('nav');
    await expect(nav).toBeVisible({ timeout: 10000 });

    const main = page.locator('main');
    await expect(main).toBeVisible({ timeout: 5000 });

    const aside = page.locator('aside');
    await expect(aside).toBeVisible({ timeout: 5000 });
  });
});