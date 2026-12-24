import { test, expect } from '@playwright/test';

test('combined calendar, paper switch, dictation and podcast resume', async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    (window as any).SpeechRecognition = class {
      onresult!: (e: unknown) => void;
      start() {
        this.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'Explain this example' } }] });
      }
      abort() {}
    };
  });
  await page.route('**/api/speech', route => route.fulfill({ status: 429, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await page.route('**/api/coach', route => route.fulfill({
    body: route.request().postDataJSON().studio === 'episode'
      ? 'Host: Ready?\nTutor: Start with the decision.'
      : 'Compare the two options.'
  }));
  await page.goto('/academy');
  await page.locator('.ac-day').first().waitFor({ timeout: 60000 });
  await expect(page.locator('.ac-day')).toHaveCount(7);
  const switcher = page.locator('.academy-switch');
  const target = (await switcher.textContent())?.includes('APM') ? 'apm-masterclass' : 'timboi14masterclass';
  await expect(switcher).toHaveAttribute('href', 'https://' + target + '.vercel.app/');
  const download = page.waitForEvent('download');
  await page.getByText('Both calendars').click();
  const ics = await (await download).createReadStream();
  let calendar = '';
  for await (const chunk of ics) calendar += chunk;
  for (const paper of ['AFM', 'APM']) expect(calendar).toContain('UID:' + paper + '-');
  await page.locator('.ac nav').getByText('Progress').click();
  await page.locator('.ac nav').getByText('Listen & ask').click();
  await page.getByLabel('Send automatically', { exact: false }).check();
  await page.getByText('Dictate', { exact: true }).click();
  await expect(page.getByText(/Compare the two options/)).toBeVisible();
  await page.getByText('Create two-host podcast').click();
  await page.getByText('Back to original').waitFor();
  await page.getByLabel('Next passage').click();
  await page.reload();
  await expect(page.getByText('Passage 2 of 2')).toBeVisible({timeout: 30000});
  await page.getByText('Back to original').click();
  await expect(page.getByText('Passage 1 of 5')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});
