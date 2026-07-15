/**
 * Take the screenshots in the README, against the real app.
 *
 * Start it first:
 *   docker compose up -d
 *   npm run build:ui && ADMIN_TOKEN=demo-admin-token npm run dev
 *   npx tsx scripts/screenshot.ts
 *
 * Regenerated rather than drawn, so the README cannot drift away from what the UI
 * actually looks like.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL ?? 'http://localhost:3210';
const TOKEN = process.env.ADMIN_TOKEN ?? 'demo-admin-token';
const OUT = join(__dirname, '..', 'docs');

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch();

  for (const theme of ['light', 'dark'] as const) {
    const page = await browser.newPage({
      viewport: { width: 1100, height: 900 },
      colorScheme: theme,
      deviceScaleFactor: 2,
    });

    await page.goto(BASE);

    await page.getByLabel('Admin token').fill(TOKEN);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('heading', { name: 'new-checkout' }).waitFor();
    // The audit list is a second request. Screenshotting as soon as the flags
    // appear catches the page before it arrives, and the README ends up showing a
    // panel that looks like it does not exist.
    await page.getByRole('heading', { name: 'What changed' }).waitFor();

    await page.screenshot({ path: join(OUT, `flags-${theme}.png`), fullPage: true });
    console.log(`wrote docs/flags-${theme}.png`);

    // The evaluator, answering the question people actually ask.
    await page.getByLabel('User id').fill('user-42');
    await page.getByLabel('Context').fill('{"country":"FR"}');
    await page.getByRole('button', { name: 'Evaluate' }).click();
    await page.locator('.result').waitFor();

    if (theme === 'light') {
      await page.locator('.tester').screenshot({ path: join(OUT, 'evaluate.png') });
      console.log('wrote docs/evaluate.png');
    }

    await page.close();
  }

  await browser.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
