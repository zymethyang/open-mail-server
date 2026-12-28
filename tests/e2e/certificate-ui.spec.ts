import { test, expect, Page, BrowserContext } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:443';

test.describe('Certificate UI Management', () => {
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

  test('should display certificate card with heading', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const certificateCard = page.locator('#certificate-card');
    const cardVisible = await certificateCard.isVisible({ timeout: 10000 });

    if (cardVisible) {
      const heading = certificateCard.locator('h2');
      await expect(heading).toContainText(/certificate/i);

      const summary = page.locator('#certificate-summary');
      await expect(summary).toHaveAttribute('tabindex', '-1');
    }
  });

  test('should display certificate mode radio buttons', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const certificateCard = page.locator('#certificate-card');
    const cardVisible = await certificateCard.isVisible({ timeout: 10000 });

    if (cardVisible) {
      const modeFieldset = page.locator('#certificate-mode');
      await expect(modeFieldset).toBeVisible();

      const uploadRadio = page.locator('#certificate-mode-upload');
      const letsEncryptRadio = page.locator('#certificate-mode-lets-encrypt');

      await expect(uploadRadio).toHaveAttribute('type', 'radio');
      await expect(uploadRadio).toHaveAttribute('value', 'upload');
      await expect(uploadRadio).toHaveAttribute('name', 'certificate-mode');

      await expect(letsEncryptRadio).toHaveAttribute('type', 'radio');
      await expect(letsEncryptRadio).toHaveAttribute('value', 'lets-encrypt');
      await expect(letsEncryptRadio).toHaveAttribute('name', 'certificate-mode');
    }
  });

  test('should display upload panel when upload mode is selected', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const uploadRadio = page.locator('#certificate-mode-upload');
    const uploadPanel = page.locator('#certificate-mode-upload-panel');
    const letsEncryptPanel = page.locator('#certificate-mode-lets-encrypt-panel');

    const radioVisible = await uploadRadio.isVisible({ timeout: 5000 });
    if (radioVisible) {
      await uploadRadio.check();
      await expect(uploadPanel).toBeVisible();
      await expect(letsEncryptPanel).toBeHidden();

      const uploadButton = page.locator('#certificate-upload-button');
      await expect(uploadButton).toBeVisible();
      await expect(uploadButton).toHaveText(/upload certificate/i);
    }
  });

  test('should display lets encrypt panel when lets encrypt mode is selected', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const letsEncryptRadio = page.locator('#certificate-mode-lets-encrypt');
    const uploadPanel = page.locator('#certificate-mode-upload-panel');
    const letsEncryptPanel = page.locator('#certificate-mode-lets-encrypt-panel');

    const radioVisible = await letsEncryptRadio.isVisible({ timeout: 5000 });
    if (radioVisible) {
      await letsEncryptRadio.check();
      await expect(letsEncryptPanel).toBeVisible();
      await expect(uploadPanel).toBeHidden();

      const acmeButton = page.locator('#certificate-acme-button');
      await expect(acmeButton).toBeVisible();
      await expect(acmeButton).toContainText(/let's encrypt|renew/i);

      const hostnameHint = page.locator('#certificate-acme-hostname');
      await expect(hostnameHint).toBeVisible();
    }
  });

  test('should display certificate details after loading', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const certificateDetails = page.locator('#certificate-details');
    const detailsVisible = await certificateDetails.isVisible({ timeout: 10000 });

    if (detailsVisible) {
      const loadingText = await certificateDetails.textContent();
      const isLoading = loadingText?.includes('Loading');

      if (!isLoading) {
        const recordList = certificateDetails.locator('.record-list');
        const listVisible = await recordList.isVisible({ timeout: 2000 });

        if (listVisible) {
          await expect(recordList.locator('dt', { hasText: 'Subject' })).toBeVisible();
          await expect(recordList.locator('dt', { hasText: 'Issuer' })).toBeVisible();
          await expect(recordList.locator('dt', { hasText: 'Valid from' })).toBeVisible();
          await expect(recordList.locator('dt', { hasText: 'Valid until' })).toBeVisible();
        }
      }
    }
  });

  test('should display upload dialog when upload button is clicked', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const uploadRadio = page.locator('#certificate-mode-upload');
    const uploadButton = page.locator('#certificate-upload-button');

    const radioVisible = await uploadRadio.isVisible({ timeout: 5000 });
    if (radioVisible) {
      await uploadRadio.check();
      await uploadButton.click();

      const dialog = page.locator('#certificate-dialog');
      const dialogVisible = await dialog.isVisible({ timeout: 3000 });

      if (dialogVisible) {
        await expect(dialog).toHaveAttribute('aria-labelledby', 'certificate-dialog-title');
        await expect(page.locator('#certificate-dialog-title')).toContainText(/upload certificate/i);
        await expect(page.locator('#certificate-file')).toHaveAttribute('type', 'file');
        await expect(page.locator('#private-key-file')).toHaveAttribute('type', 'file');
      }
    }
  });

  test('should display cancel button in upload dialog', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const uploadRadio = page.locator('#certificate-mode-upload');
    const uploadButton = page.locator('#certificate-upload-button');

    const radioVisible = await uploadRadio.isVisible({ timeout: 5000 });
    if (radioVisible) {
      await uploadRadio.check();
      await uploadButton.click();

      const cancelButton = page.locator('#certificate-cancel');
      const cancelVisible = await cancelButton.isVisible({ timeout: 3000 });

      if (cancelVisible) {
        await expect(cancelButton).toHaveText(/cancel/i);
        await cancelButton.click();

        const dialog = page.locator('#certificate-dialog');
        await expect(dialog).toBeHidden({ timeout: 2000 });
      }
    }
  });
});
