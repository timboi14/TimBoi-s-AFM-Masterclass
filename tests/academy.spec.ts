import { test, expect } from '@playwright/test';

test('combined calendar, paper switch, dictation and podcast resume', async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    (window as any).SpeechRecognition = class {
      onresult!: (e: unknown) => void;
      start() {
        this.onresult({
          resultIndex: 0,
          results: [
            { isFinal: true, 0: { transcript: 'Explain this example' } },
          ],
        });
      }
      abort() {}
    };
  });
  await page.route('**/api/speech', (route) =>
    route.fulfill({
      status: 429,
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  );
  await page.route('**/api/coach', (route) =>
    route.fulfill({
      body:
        route.request().postDataJSON().studio === 'episode'
          ? 'Host: Ready?\nTutor: Start with the decision.'
          : 'Compare the two options.',
    }),
  );
  await page.goto('/academy');
  await page.locator('.ac-day').first().waitFor({ timeout: 60000 });
  await expect(page.locator('.ac-day')).toHaveCount(7);
  const switcher = page.locator('.academy-switch');
  const target = (await switcher.textContent())?.includes('APM')
    ? 'apm-masterclass'
    : 'timboi14masterclass';
  await expect(switcher).toHaveAttribute(
    'href',
    'https://' + target + '.vercel.app/',
  );
  const download = page.waitForEvent('download');
  await page.getByText('Both calendars').click();
  const ics = await (await download).createReadStream();
  let calendar = '';
  for await (const chunk of ics) calendar += chunk;
  for (const paper of ['AFM', 'APM'])
    expect(calendar).toContain('UID:' + paper + '-');
  await page.locator('.ac nav').getByText('Progress').click();
  await page.locator('.ac nav').getByText('Listen & ask').click();
  await page.getByLabel('Send automatically', { exact: false }).check();
  await page.getByText('Dictate', { exact: true }).click();
  await expect(
    page.locator('.chat-log').getByText(/Compare the two options/),
  ).toBeVisible();
  await page.getByText('Create two-host podcast').click();
  await page.getByText('Back to original').waitFor();
  await page.getByLabel('Next passage').click();
  await page.reload();
  await expect(page.getByText('Passage 2 of 2')).toBeVisible({
    timeout: 30000,
  });
  await page.getByText('Back to original').click();
  await expect(page.getByText('Passage 1 of 5')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
});

test('voice interruption, follow-up, timed resume, and full text context', async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.addInitScript(() => {
    (window as any).SpeechRecognition = class {
      onstart!: () => void;
      start() {
        (window as any).rec = this;
        this.onstart();
      }
      abort() {
        (window as any).rec = null;
      }
    };
    const audio = HTMLMediaElement.prototype;
    Object.defineProperty(audio, 'readyState', { get: () => 4 });
    Object.defineProperty(audio, 'paused', {
      get() {
        return !this.live;
      },
    });
    Object.defineProperty(audio, 'currentTime', {
      get() {
        return this.at || 0;
      },
      set(t) {
        this.at = t;
      },
    });
    audio.play = async function () {
      (this as any).live = true;
    };
    audio.pause = function () {
      (this as any).live = false;
    };
    audio.load = function () {
      this.currentTime = 0;
    };
  });
  const say = (text: string, final = true) =>
    page.evaluate(
      ({ text, final }) =>
        (window as any).rec.onresult({
          resultIndex: 0,
          results: [{ isFinal: final, 0: { transcript: text } }],
        }),
      { text, final },
    );
  const said: string[] = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/api/speech') && req.method() === 'POST')
      said.push(req.postDataJSON().text);
  });
  const requests: any[] = [];
  await page.route('**/api/speech', (r) =>
    r.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: 'mock',
    }),
  );
  await page.route('**/api/coach', (r) => {
    const req = r.request().postDataJSON();
    requests.push(req);
    return r.fulfill({
      body:
        req.studio === 'episode'
          ? 'Host: First point.\nTutor: Second point.'
          : 'Explanation ' + requests.length,
    });
  });
  await page.goto('/academy?tab=listen');
  await page.locator('.source-pick > summary').click({ timeout: 45000 });
  await page
    .getByText('Read a long question or pasted text')
    .click({ timeout: 45000 });
  const paper =
    'Start here. ' +
    'Evaluate the business. '.repeat(600) +
    'The cobalt margin is 23 percent. End.';
  await page.getByRole('textbox', { name: 'Question paper text' }).fill(paper);
  await page.getByText('Load text', { exact: true }).click();
  await expect(page.locator('.spoken')).toContainText('Start here');
  const transcript = await page.locator('.transcript').allTextContents();
  expect(transcript.map((s) => s.split(' — ')[1]).join(' ')).toBe(paper);
  await page.getByText('Create two-host podcast').click();
  await page.getByText('Back to original').waitFor();
  await page.getByText('Start hands-free', { exact: true }).click();
  const a = page.locator('.studio audio');
  await a.evaluate((e: HTMLAudioElement) => (e.currentTime = 12.5));
  await say('An unrelated phrase');
  await say('Hey tutor', false);
  await expect
    .poll(() => a.evaluate((e: HTMLAudioElement) => e.paused))
    .toBe(true);
  await say('Hey tutor what is the cobalt margin?');
  await expect(page.locator('.ac-player small')).toContainText(
    'Coach speaking',
  );
  expect(requests[1].paperContext).toContain('23 percent');
  await say('Hey Tutor');
  await say('Why is it important?');
  await expect(
    page.locator('.chat-log').getByText(/Explanation 3/),
  ).toBeVisible();
  expect(requests[2].partRequirement).toContain('Explanation 2');
  await expect(page.locator('.ac-player small')).toContainText(
    'Coach speaking',
  );
  await a.evaluate((e) => e.dispatchEvent(new Event('ended')));
  await expect(page.locator('.ac-player small')).toContainText('Playing');
  expect(await a.evaluate((e: HTMLAudioElement) => e.currentTime)).toBe(12.5);
  await say('Hey Tutor read the whole question');
  await expect(page.locator('.spoken')).toContainText('Start here');
  await say('Hey Tutor stop listening');
  await expect(
    page.getByText('Start hands-free', { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => !!(window as any).rec)).toBe(false);
  expect(requests).toHaveLength(3);
  await page.getByText('Read a long question or pasted text').click();
  await page
    .getByRole('textbox', { name: 'Question paper text' })
    .fill(
      'KAPLAN PUBLISHING 12\nDemand fell. Revenue growth slowed.\nYear | Sales | Costs\n2025 | 330 | 180\n2026 | 290 | 150\nRequired: Evaluate margins. (6 marks)',
    );
  await page.getByText('Load text', { exact: true }).click();
  const spoken = page.locator('.spoken');
  await expect(spoken).toContainText('Demand fell.');
  await expect(spoken).not.toContainText('KAPLAN');
  await expect(spoken).not.toContainText('330');
  await page.getByText('Start hands-free', { exact: true }).click();
  await spoken.getByText('Revenue', { exact: true }).click();
  await say('Hey Tutor read from this word');
  await expect
    .poll(() => said.some((x) => x.startsWith('Revenue growth')))
    .toBe(true);
  await say('Hey Tutor read from evaluate margins');
  await expect
    .poll(() => said.some((x) => x.startsWith('Evaluate margins.')))
    .toBe(true);
  await expect(page.locator('.ac-player small')).toContainText('Playing');
  const guide = requests.find((r) => r.studio === 'guide');
  expect(guide.paperContext).toContain('330');
  expect(guide.paperContext).toContain('Evaluate margins');
  await a.evaluate((e) => e.dispatchEvent(new Event('ended')));
  await expect(page.locator('.spoken')).toContainText('Explanation 4');
  await expect(page.locator('.ac-player small')).toContainText(
    'Coach speaking',
  );
  await a.evaluate((e) => e.dispatchEvent(new Event('ended')));
  await expect(page.locator('.ac-player small')).toContainText('Finished');
});

test('tap the second repeated word and follow a seek at tablet sizes', async ({
  page,
}) => {
  test.setTimeout(120000);
  const texts: string[] = [];
  await page.addInitScript(() => {
    const proto = HTMLMediaElement.prototype;
    Object.defineProperty(proto, 'duration', { get: () => 12 });
    Object.defineProperty(proto, 'currentTime', {
      get() {
        return this.cursor || 0;
      },
      set(n) {
        this.cursor = n;
        this.dispatchEvent(new Event('seeked'));
      },
    });
    proto.play = async function () {
      this.dispatchEvent(new Event('playing'));
    };
    proto.load = function () {
      this.currentTime = 0;
    };
  });
  await page.route('**/api/speech', (r) => {
    if (r.request().method() === 'POST')
      texts.push(r.request().postDataJSON().text);
    return r.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: 'fixture',
    });
  });
  await page.route('**/api/coach', (r) => r.fulfill({ status: 429 }));
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/academy?tab=listen');
  await page.locator('.source-pick > summary').click({ timeout: 60000 });
  await page.getByText('Read a long question or pasted text').click();
  await page
    .getByRole('textbox', { name: 'Question paper text' })
    .fill('Cash fell. Cash rose by £1,000 after the new KPI was introduced.');
  await page.getByText('Load text', { exact: true }).click();
  await page
    .locator('.spoken [data-word]')
    .filter({ hasText: /^Cash$/ })
    .nth(1)
    .click();
  await expect
    .poll(() => texts[0])
    .toBe('Cash rose by £1,000 after the new KPI was introduced.');
  await expect(page.locator('.ac-player small')).toContainText('Playing');
  await expect(page.locator('.is-spoken')).toHaveAttribute('data-word', '11');
  await page
    .locator('.studio audio')
    .evaluate((a: HTMLAudioElement) => (a.currentTime = 11.99));
  await expect(page.locator('.is-spoken')).toHaveText('introduced.');
  await page.getByRole('button', { name: 'Focus', exact: true }).click();
  for (const [width, height] of [
    [768, 1024],
    [1180, 820],
    [580, 800],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBe(0);
  }
});
test('spoken coaching retries weak reasoning and checks independent recall the next day',async({page})=>{
  test.setTimeout(90000);
  const replies=['QUESTION\nWhich assumption matters most?', 'RETRY\nCheck the baseline. Why is the comparison fair?', 'CLEAR\nYou justified the relevant baseline.', 'QUESTION\nWhat if the comparison period changes?', 'CLEAR\nYou adjusted consistently.'];
  const modes:string[]=[];
  await page.route('**/api/speech',r=>r.fulfill({status:429,headers:{'Access-Control-Allow-Origin':'*'}}));
  await page.route('**/api/coach',r=>{
    const data=r.request().postDataJSON();
    modes.push(data.studio+':'+JSON.parse(data.partRequirement).task);
    return r.fulfill({body:replies.shift()});
  });
  await page.goto('/academy?tab=listen&chapter=0');
  const start=page.getByRole('button',{name:'Challenge me',exact:true});
  const answer=async(text:string)=>{
    await page.getByLabel('Ask your tutor',{exact:true}).fill(text);
    await page.getByRole('button',{name:'Ask',exact:true}).click();
  };
  await start.click();
  await expect(page.locator('.chat-log').getByText(/Which assumption matters/)).toBeVisible();
  await answer('I have no idea');
  await expect(page.locator('.chat-log').getByText(/Check the baseline/)).toBeVisible();
  await answer('Compare using the same period and price base.');
  await expect(page.getByText(/Explained once/)).toBeVisible();
  await page.addInitScript(()=>{const now=Date.now();Date.now=()=>now+90000000});
  await page.reload();
  await expect(page.getByText(/Review weak spots · 1 due/)).toBeVisible();
  await start.click();
  await expect(page.locator('.chat-log').getByText(/comparison period changes/)).toBeVisible();
  await answer('Adjust periods for seasonality before comparing.');
  await expect(page.getByText(/Explained independently/)).toBeVisible();
  expect(modes).toEqual(['challenge:START','challenge:CHECK','challenge:CHECK','challenge:START','challenge:CHECK']);
});
