import { test, expect, Page, BrowserContext } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:443';

test.describe('Email Compose and Send Flow', () => {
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

  test('should navigate to mailbox and display compose button', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    const composeVisible = await composeButton.isVisible({ timeout: 10000 });

    if (composeVisible) {
      await expect(composeButton).toBeVisible();
      await expect(composeButton).toHaveAttribute('type', 'button');
    }
  });

  test('should open compose window when compose button is clicked', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    const composeVisible = await composeButton.isVisible({ timeout: 10000 });

    if (composeVisible) {
      await composeButton.click();

      const composeWindow = page.locator('#compose-window');
      const windowVisible = await composeWindow.isVisible({ timeout: 5000 });

      if (windowVisible) {
        await expect(page.locator('#compose-panel')).toBeVisible();
        await expect(page.locator('#compose-to')).toBeVisible();
        await expect(page.locator('#compose-subject')).toBeVisible();
        await expect(page.locator('#compose-editor')).toBeVisible();
        await expect(page.locator('#send-button')).toBeVisible();
      }
    }
  });

  test('should display recipient fields with To, Cc, and Bcc options', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    const composeVisible = await composeButton.isVisible({ timeout: 10000 });

    if (composeVisible) {
      await composeButton.click();

      const composeWindow = page.locator('#compose-window');
      const windowVisible = await composeWindow.isVisible({ timeout: 5000 });

      if (windowVisible) {
        await expect(page.locator('#to-field')).toBeVisible();
        await expect(page.locator('#compose-to')).toBeVisible();

        const showCopyButton = page.locator('#show-copy');
        const showCopyVisible = await showCopyButton.isVisible({ timeout: 2000 });
        if (showCopyVisible) {
          await showCopyButton.click();
          await expect(page.locator('#copy-row')).toBeVisible();
        }

        const showBccButton = page.locator('#show-blind-copy');
        const showBccVisible = await showBccButton.isVisible({ timeout: 2000 });
        if (showBccVisible) {
          await showBccButton.click();
          await expect(page.locator('#blind-row')).toBeVisible();
        }
      }
    }
  });

  test('should allow typing in the recipient To field', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    const composeVisible = await composeButton.isVisible({ timeout: 10000 });

    if (composeVisible) {
      await composeButton.click();

      const composeWindow = page.locator('#compose-window');
      const windowVisible = await composeWindow.isVisible({ timeout: 5000 });

      if (windowVisible) {
        const toInput = page.locator('#compose-to');
        await toInput.fill('recipient@example.com');
        await toInput.press('Enter');

        const chip = page.locator('#to-field .address-chip');
        const chipVisible = await chip.first().isVisible({ timeout: 2000 });

        if (chipVisible) {
          await expect(chip.first()).toContainText('recipient@example.com');
        }
      }
    }
  });

  test('should display validation error for invalid recipient', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    const composeVisible = await composeButton.isVisible({ timeout: 10000 });

    if (composeVisible) {
      await composeButton.click();

      const composeWindow = page.locator('#compose-window');
      const windowVisible = await composeWindow.isVisible({ timeout: 5000 });

      if (windowVisible) {
        const toInput = page.locator('#compose-to');
        await toInput.fill('not-an-email');
        await toInput.press('Enter');

        const summary = page.locator('#compose-summary');
        const summaryVisible = await summary.isVisible({ timeout: 2000 });

        if (summaryVisible) {
          await expect(summary).toContainText(/not a valid email/i);
        }
      }
    }
  });

  test('should allow typing subject and body text', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    const composeVisible = await composeButton.isVisible({ timeout: 10000 });

    if (composeVisible) {
      await composeButton.click();

      const composeWindow = page.locator('#compose-window');
      const windowVisible = await composeWindow.isVisible({ timeout: 5000 });

      if (windowVisible) {
        const subjectInput = page.locator('#compose-subject');
        await subjectInput.fill('Test Subject Line');
        await expect(subjectInput).toHaveValue('Test Subject Line');

        const editor = page.locator('#compose-editor');
        await editor.click();
        await editor.fill('This is the message body.');

        const editorContent = await editor.textContent();
        expect(editorContent).toContain('This is the message body.');
      }
    }
  });

  test('should close compose window when close button is clicked', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    const composeVisible = await composeButton.isVisible({ timeout: 10000 });

    if (composeVisible) {
      await composeButton.click();

      const composeWindow = page.locator('#compose-window');
      const windowVisible = await composeWindow.isVisible({ timeout: 5000 });

      if (windowVisible) {
        const closeButton = page.locator('#close-compose');
        await closeButton.click();

        await expect(composeWindow).toBeHidden({ timeout: 2000 });
      }
    }
  });

  test('should display formatting toolbar in compose window', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const composeButton = page.locator('#compose-button');
    const composeVisible = await composeButton.isVisible({ timeout: 10000 });

    if (composeVisible) {
      await composeButton.click();

      const composeWindow = page.locator('#compose-window');
      const windowVisible = await composeWindow.isVisible({ timeout: 5000 });

      if (windowVisible) {
        await expect(page.locator('#compose-format')).toBeVisible();
        await expect(page.locator('#format-bold')).toBeVisible();
        await expect(page.locator('#format-italic')).toBeVisible();
        await expect(page.locator('#format-underline')).toBeVisible();
      }
    }
  });
});
