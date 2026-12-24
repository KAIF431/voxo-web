const { test, expect } = require('@playwright/test');

const viewports = [
  { name: 'Mobile SE', width: 320, height: 568 },
  { name: 'Mobile S20', width: 360, height: 740 },
  { name: 'Desktop', width: 1440, height: 900 }
];

test.describe('Voxo PWA Layout & Health', () => {
  for (const vp of viewports) {
    test(`Verify layout on ${vp.name} (${vp.width}px)`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      // Navigate to the app (baseURL from config)
      await page.goto('/');

      // 1. Check for basic elements
      await expect(page.locator('#app')).toBeVisible();

      // 2. Check for horizontal overflow
      const overflow = await page.evaluate(() => {
        return document.documentElement.scrollWidth > window.innerWidth;
      });
      expect(overflow, `Horizontal overflow detected on ${vp.name}`).toBe(false);

      // 3. Check for specific Voxo branding
      await expect(page.locator('h1').first()).toContainText('Voxo');
    });
  }
});
