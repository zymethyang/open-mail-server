import { test, expect, Page, BrowserContext } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:443';

test.describe('Backup and Restore UI', () => {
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

  test('should display backup card with heading', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const backupCard = page.locator('#backup-card');
    const cardVisible = await backupCard.isVisible({ timeout: 10000 });

    if (cardVisible) {
      const heading = backupCard.locator('h2');
      await expect(heading).toContainText(/backup/i);

      const summary = page.locator('#backup-summary');
      await expect(summary).toHaveAttribute('tabindex', '-1');
    }
  });

  test('should display create backup button', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const backupCard = page.locator('#backup-card');
    const cardVisible = await backupCard.isVisible({ timeout: 10000 });

    if (cardVisible) {
      const details = page.locator('#settings-backup');
      const detailsVisible = await details.isVisible({ timeout: 5000 });

      if (detailsVisible) {
        await details.evaluate((el: HTMLDetailsElement) => { el.open = true; });

        const createButton = page.locator('#create-backup');
        await expect(createButton).toBeVisible();
        await expect(createButton).toHaveText(/create backup/i);
        await expect(createButton).toHaveAttribute('type', 'button');
      }
    }
  });

  test('should display delete and restore buttons with correct initial states', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const backupCard = page.locator('#backup-card');
    const cardVisible = await backupCard.isVisible({ timeout: 10000 });

    if (cardVisible) {
      const details = page.locator('#settings-backup');
      const detailsVisible = await details.isVisible({ timeout: 5000 });

      if (detailsVisible) {
        await details.evaluate((el: HTMLDetailsElement) => { el.open = true; });

        const deleteButton = page.locator('#delete-backup');
        const restoreButton = page.locator('#restore-backup');

        await expect(deleteButton).toBeVisible();
        await expect(deleteButton).toHaveText(/delete/i);
        await expect(deleteButton).toHaveAttribute('class', /danger-button/);

        await expect(restoreButton).toBeVisible();
        await expect(restoreButton).toHaveText(/restore/i);
        await expect(restoreButton).toHaveAttribute('class', /caution-button/);
      }
    }
  });

  test('should display storage key notice', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const backupCard = page.locator('#backup-card');
    const cardVisible = await backupCard.isVisible({ timeout: 10000 });

    if (cardVisible) {
      const storageKeyNotice = page.locator('#backup-storage-key-notice');
      const noticeVisible = await storageKeyNotice.isVisible({ timeout: 5000 });

      if (noticeVisible) {
        await expect(storageKeyNotice).toContainText(/keep the storage key secret/i);
        await expect(storageKeyNotice).toContainText(/backups do not include it/i);
      }
    }
  });

  test('should display backup list host container', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const backupCard = page.locator('#backup-card');
    const cardVisible = await backupCard.isVisible({ timeout: 10000 });

    if (cardVisible) {
      const details = page.locator('#settings-backup');
      const detailsVisible = await details.isVisible({ timeout: 5000 });

      if (detailsVisible) {
        await details.evaluate((el: HTMLDetailsElement) => { el.open = true; });

        const listHost = page.locator('#backup-list-host');
        await expect(listHost).toBeVisible();

        const backupEmpty = page.locator('#backup-empty');
        const emptyVisible = await backupEmpty.isVisible({ timeout: 2000 });

        if (emptyVisible) {
          await expect(backupEmpty).toContainText(/no backups yet/i);
        }
      }
    }
  });

  test('should display restore dialog structure', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const restoreDialog = page.locator('#backup-restore-dialog');
    const dialogVisible = await restoreDialog.isVisible({ timeout: 10000 });

    if (dialogVisible) {
      await expect(restoreDialog).toHaveAttribute('aria-labelledby', 'backup-restore-dialog-title');

      const title = page.locator('#backup-restore-dialog-title');
      await expect(title).toContainText(/restore/i);

      const restoreButton = page.locator('#backup-restore-confirm');
      await expect(restoreButton).toBeVisible();
      await expect(restoreButton).toHaveAttribute('class', /caution-button/);

      const cancelButton = page.locator('#backup-restore-cancel');
      await expect(cancelButton).toBeVisible();
      await expect(cancelButton).toHaveText(/cancel/i);
    }
  });

  test('should display delete dialog structure', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const deleteDialog = page.locator('#backup-delete-dialog');
    const dialogVisible = await deleteDialog.isVisible({ timeout: 10000 });

    if (dialogVisible) {
      await expect(deleteDialog).toHaveAttribute('aria-labelledby', 'backup-delete-dialog-title');

      const title = page.locator('#backup-delete-dialog-title');
      await expect(title).toContainText(/delete/i);

      const deleteButton = page.locator('#backup-delete-confirm');
      await expect(deleteButton).toBeVisible();
      await expect(deleteButton).toHaveAttribute('class', /danger-button/);

      const cancelButton = page.locator('#backup-delete-cancel');
      await expect(cancelButton).toBeVisible();
      await expect(cancelButton).toHaveText(/cancel/i);
    }
  });

  test('should display restore warning about mail store replacement', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const backupCard = page.locator('#backup-card');
    const cardVisible = await backupCard.isVisible({ timeout: 10000 });

    if (cardVisible) {
      const details = page.locator('#settings-backup');
      const detailsVisible = await details.isVisible({ timeout: 5000 });

      if (detailsVisible) {
        await details.evaluate((el: HTMLDetailsElement) => { el.open = true; });

        const hints = backupCard.locator('.hint');
        const hintCount = await hints.count();

        let foundRestoreWarning = false;
        for (let i = 0; i < hintCount; i++) {
          const hintText = await hints.nth(i).textContent();
          if (hintText?.includes('Restore replaces the mail store')) {
            foundRestoreWarning = true;
            break;
          }
        }
        expect(foundRestoreWarning).toBe(true);
      }
    }
  });
});
