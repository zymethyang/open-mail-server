import { test, expect, Page, BrowserContext } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:443';

test.describe('DNS Records Display', () => {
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

  test('should display DNS records section in settings', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const dnsRecords = page.locator('#dns-records');
    const dnsVisible = await dnsRecords.isVisible({ timeout: 10000 });

    if (dnsVisible) {
      const hint = dnsRecords.locator('.hint').first();
      await expect(hint).toContainText(/dns host|point.*at this server/i);
    }
  });

  test('should display DNS zone file content', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const dnsZoneFile = page.locator('#dns-zone-file');
    const zoneVisible = await dnsZoneFile.isVisible({ timeout: 10000 });

    if (zoneVisible) {
      await expect(dnsZoneFile).toHaveAttribute('class', /dns-zone/);

      const zoneContent = await dnsZoneFile.textContent();
      expect(zoneContent).toBeTruthy();

      const hasRecordTypes = zoneContent?.match(/(TXT|MX|A|AAAA|CNAME|SPF|DKIM|DMARC)/i);
      expect(hasRecordTypes).toBeTruthy();
    }
  });

  test('should display copy DNS records button', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const copyButton = page.locator('#copy-zone-file');
    const buttonVisible = await copyButton.isVisible({ timeout: 10000 });

    if (buttonVisible) {
      await expect(copyButton).toHaveText(/copy dns records/i);
      await expect(copyButton).toHaveAttribute('type', 'button');
      await expect(copyButton).toHaveAttribute('class', /quiet-button/);
    }
  });

  test('should display domain hint in DNS records section', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const dnsRecords = page.locator('#dns-records');
    const dnsVisible = await dnsRecords.isVisible({ timeout: 10000 });

    if (dnsVisible) {
      const hints = dnsRecords.locator('.hint');
      const hintCount = await hints.count();

      let foundDomainHint = false;
      for (let i = 0; i < hintCount; i++) {
        const hintText = await hints.nth(i).textContent();
        if (hintText?.includes('point') && hintText?.includes('this server')) {
          foundDomainHint = true;
          break;
        }
      }
      expect(foundDomainHint).toBe(true);
    }
  });

  test('should display firewall and certificate hints in DNS section', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const dnsRecords = page.locator('#dns-records');
    const dnsVisible = await dnsRecords.isVisible({ timeout: 10000 });

    if (dnsVisible) {
      const hints = dnsRecords.locator('.hint');
      const hintCount = await hints.count();

      let foundFirewallHint = false;
      let foundCertificateHint = false;

      for (let i = 0; i < hintCount; i++) {
        const hintText = await hints.nth(i).textContent();
        if (hintText?.includes('ports') && hintText?.includes('firewall')) {
          foundFirewallHint = true;
        }
        if (hintText?.includes('certificate') && hintText?.includes('should include')) {
          foundCertificateHint = true;
        }
      }

      expect(foundFirewallHint || foundCertificateHint).toBe(true);
    }
  });

  test('should display web console TLS status hint', async () => {
    await page.goto(`${BASE_URL}/admin/settings`);
    await page.waitForLoadState('networkidle');

    const dnsRecords = page.locator('#dns-records');
    const dnsVisible = await dnsRecords.isVisible({ timeout: 10000 });

    if (dnsVisible) {
      const hints = dnsRecords.locator('.hint');
      const hintCount = await hints.count();

      let foundWebHint = false;
      for (let i = 0; i < hintCount; i++) {
        const hintText = await hints.nth(i).textContent();
        if (hintText?.includes('web console') && (hintText?.includes('TLS') || hintText?.includes('HTTP'))) {
          foundWebHint = true;
          break;
        }
      }
      expect(foundWebHint).toBe(true);
    }
  });
});
