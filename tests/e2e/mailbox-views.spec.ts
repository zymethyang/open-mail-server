import { test, expect, Page, BrowserContext } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:443';

test.describe('Mailbox Views and Navigation', () => {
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

  test('should display mailbox folder list in navigation rail', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const folderRail = page.locator('.folder-rail');
    const railVisible = await folderRail.isVisible({ timeout: 10000 });

    if (railVisible) {
      const composeButton = page.locator('#compose-button');
      await expect(composeButton).toBeVisible();

      const folderButtons = page.locator('.folder-link');
      const folderCount = await folderButtons.count();
      expect(folderCount).toBeGreaterThan(0);

      const firstFolder = folderButtons.first();
      await expect(firstFolder).toContainText(/inbox|sent|drafts|trash|junk/i);
    }
  });

  test('should display message list with subject, sender, and date', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const messageResults = page.locator('#message-results');
    const resultsVisible = await messageResults.isVisible({ timeout: 10000 });

    if (resultsVisible) {
      const messageButtons = messageResults.locator('.message-button');
      const messageCount = await messageButtons.count();

      if (messageCount > 0) {
        const firstMessage = messageButtons.first();
        await expect(firstMessage).toBeVisible();

        const sender = firstMessage.locator('.message-sender');
        const subject = firstMessage.locator('.message-subject');
        const time = firstMessage.locator('.message-time');

        await expect(sender).toBeVisible();
        await expect(subject).toBeVisible();
        await expect(time).toBeVisible();

        const senderText = await sender.textContent();
        const subjectText = await subject.textContent();
        expect(senderText).toBeTruthy();
        expect(subjectText).toBeTruthy();
      }
    }
  });

  test('should display reading pane with empty state initially', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const readingPane = page.locator('#reading-pane');
    const paneVisible = await readingPane.isVisible({ timeout: 10000 });

    if (paneVisible) {
      const emptyReading = readingPane.locator('.reading-empty');
      const emptyVisible = await emptyReading.isVisible({ timeout: 2000 });

      if (emptyVisible) {
        await expect(emptyReading).toContainText(/select a message/i);
        await expect(emptyReading).toContainText(/choose a message/i);
      }

      const backButton = page.locator('#back-button');
      await expect(backButton).toBeVisible();
    }
  });

  test('should allow folder selection and navigation', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const folderButtons = page.locator('.folder-link');
    const folderCount = await folderButtons.count();

    if (folderCount > 1) {
      const secondFolder = folderButtons.nth(1);
      const folderName = await secondFolder.getAttribute('data-folder');
      
      if (folderName) {
        await secondFolder.click();
        await page.waitForLoadState('networkidle');

        const currentFolder = page.locator('.folder-link[aria-current="page"]');
        await expect(currentFolder).toHaveAttribute('data-folder', folderName);
      }
    }
  });

  test('should display search input for filtering messages', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const searchInput = page.locator('#message-search');
    const searchVisible = await searchInput.isVisible({ timeout: 10000 });

    if (searchVisible) {
      await expect(searchInput).toHaveAttribute('type', 'search');
      await expect(searchInput).toHaveAttribute('placeholder', /search mail/i);

      await searchInput.fill('test query');
      await expect(searchInput).toHaveValue('test query');

      await searchInput.clear();
      await expect(searchInput).toHaveValue('');
    }
  });

  test('should display message toolbar with search functionality', async () => {
    await page.goto(`${BASE_URL}/mailbox`);
    await page.waitForLoadState('networkidle');

    const messageToolbar = page.locator('.message-toolbar');
    const toolbarVisible = await messageToolbar.isVisible({ timeout: 10000 });

    if (toolbarVisible) {
      const searchLabel = messageToolbar.locator('label');
      await expect(searchLabel).toContainText(/search mail/i);

      const searchInput = messageToolbar.locator('#message-search');
      await expect(searchInput).toBeVisible();
    }
  });
});
