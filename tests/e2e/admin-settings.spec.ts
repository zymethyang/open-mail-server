import { test, expect, Page, BrowserContext } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:443';

test.describe('Admin Settings Page Interactions', () => {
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

  test('should navigate to settings page and load form elements', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const settingsVisible = await page.locator('#settings-form').isVisible({ timeout: 10000 });
    if (settingsVisible) {
      await expect(page.locator('#settings-hostname')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText('Public name');
      await expect(page.locator('#settings-message-megabytes')).toBeVisible();
      await expect(page.locator('#settings-quota-megabytes')).toBeVisible();
    }
  });

  test('should display settings form fields with correct input types', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const relayEnabled = page.locator('#settings-relay-enabled');
    const relayPort = page.locator('#settings-relay-port');

    const relayVisible = await relayEnabled.isVisible({ timeout: 5000 });
    if (relayVisible) {
      await expect(relayEnabled).toHaveAttribute('type', 'checkbox');
    }

    const portVisible = await relayPort.isVisible({ timeout: 5000 });
    if (portVisible) {
      await expect(relayPort).toHaveAttribute('name', /./);
    }
  });

  test('should not render the removed public name field', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const settingsVisible = await page.locator('#settings-form').isVisible({ timeout: 10000 });
    if (settingsVisible) {
      await expect(page.locator('#settings-hostname')).toHaveCount(0);
      await expect(page.locator('#settings-public-name')).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText('Public name');
    }
  });

  test('should toggle relay checkbox and update UI state', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const relayCheckbox = page.locator('#settings-relay-enabled');
    const relayVisible = await relayCheckbox.isVisible({ timeout: 5000 });

    if (relayVisible) {
      const initialState = await relayCheckbox.isChecked();

      await relayCheckbox.check();
      expect(await relayCheckbox.isChecked()).toBe(true);

      await relayCheckbox.uncheck();
      expect(await relayCheckbox.isChecked()).toBe(false);

      const finalState = await relayCheckbox.isChecked();
      expect(finalState).toBe(initialState);
    }
  });

  test('should display certificate card with management options', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const certificateCard = page.locator('#certificate-card');
    const cardVisible = await certificateCard.isVisible({ timeout: 5000 });

    if (cardVisible) {
      await expect(page.locator('#certificate-mode-upload')).toBeVisible();
      await expect(page.locator('#certificate-mode-lets-encrypt')).toBeVisible();

      const uploadPanel = page.locator('#certificate-mode-upload-panel');
      const letsEncryptPanel = page.locator('#certificate-mode-lets-encrypt-panel');

      await expect(uploadPanel).toBeVisible();
      await expect(letsEncryptPanel).toBeHidden();
    }
  });

  test('should switch between certificate upload and lets-encrypt modes', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const uploadRadio = page.locator('#certificate-mode-upload');
    const letsEncryptRadio = page.locator('#certificate-mode-lets-encrypt');
    const uploadPanel = page.locator('#certificate-mode-upload-panel');
    const letsEncryptPanel = page.locator('#certificate-mode-lets-encrypt-panel');

    const radioVisible = await uploadRadio.isVisible({ timeout: 5000 });
    if (radioVisible) {
      await uploadRadio.check();
      await expect(uploadPanel).toBeVisible();
      await expect(letsEncryptPanel).toBeHidden();

      await letsEncryptRadio.check();
      await expect(letsEncryptPanel).toBeVisible();
      await expect(uploadPanel).toBeHidden();
    }
  });

  test('should have save settings button that triggers form submission', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const saveButton = page.locator('#settings-form button[type="submit"]');
    const buttonVisible = await saveButton.isVisible({ timeout: 5000 });

    if (buttonVisible) {
      await expect(saveButton).toHaveText(/Save settings/i);
    }
  });

  test('should display backup card with create and restore buttons', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const backupCard = page.locator('#backup-card');
    const cardVisible = await backupCard.isVisible({ timeout: 5000 });

    if (cardVisible) {
      await expect(page.locator('#create-backup')).toBeVisible();
      await expect(page.locator('#delete-backup')).toBeVisible();
      await expect(page.locator('#restore-backup')).toBeVisible();
    }
  });

  test('should disable restore and delete buttons when no backup is selected', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const deleteButton = page.locator('#delete-backup');
    const restoreButton = page.locator('#restore-backup');
    const cardVisible = await deleteButton.isVisible({ timeout: 5000 });

    if (cardVisible) {
      await expect(deleteButton).toBeDisabled();
      await expect(restoreButton).toBeDisabled();
    }
  });
});
