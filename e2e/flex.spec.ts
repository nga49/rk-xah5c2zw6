// Days that do not go to plan, on an iPhone-sized viewport: a missed session made up with today's, and twenty
// minutes instead of an hour. Neutral test values only.
import { expect, test, type Page } from '@playwright/test';

async function setup(page: Page) {
  await page.goto('./');
  await page.getByRole('button', { name: 'Set up this phone' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Test');
  await page.getByRole('textbox', { name: 'Height' }).fill('180');
  await page.getByRole('button', { name: /Next/ }).click();
  await page.getByRole('textbox', { name: 'Weight' }).fill('85');
  await page.getByRole('button', { name: /Next/ }).click();
  await page.getByLabel('Bench press 1RM').fill('150');
  await page.getByRole('button', { name: /Next/ }).click();
  await page.getByRole('button', { name: /Next/ }).click();
  await page.getByRole('button', { name: 'Start the road' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
}

async function checkIn(page: Page) {
  await page.getByLabel('Sleep hours').fill('7');
  await page.getByLabel('Sleep minutes').fill('50');
  await page.getByLabel('Garmin sleep score').fill('84');
  await page.getByRole('group', { name: 'Energy, 1 to 5' }).getByRole('button', { name: '4', exact: true }).click();
  await page.getByRole('group', { name: 'Stress, 1 to 5' }).getByRole('button', { name: '2', exact: true }).click();
  await page.getByRole('button', { name: 'Save check-in' }).click();
}

const train = (page: Page) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Train' }).click();
const today = (page: Page) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Today' }).click();
const title = (page: Page) => page.locator('.band .n');

/** Page errors, and a page wider than the phone. */
function watch(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  };
}

test('a missed Friday: both sessions on Saturday, mixed into one, and both count', async ({ page }) => {
  const clean = watch(page);
  await page.clock.setFixedTime(new Date('2026-10-19T07:30:00'));
  await setup(page);
  // Monday to Thursday trained, Friday missed.
  await page.clock.setFixedTime(new Date('2026-10-24T08:00:00'));
  await page.goto('./#/today/2026-10-19');
  await page.reload();
  for (const name of ['BLADES', 'LEVIATHAN', 'GUARDIAN', 'SPARTAN']) {
    const session = page.getByRole('checkbox', { name: new RegExp(name) });
    await session.click();
    await expect(session).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: 'Next day' }).click();
  }
  await today(page);
  await checkIn(page);

  const card = page.locator('.card', { hasText: 'DRAUPNIR + VALHALLA today?' });
  await expect(card).toContainText('Missed on Friday.');
  await card.getByRole('button', { name: 'Do both today' }).click();
  await expect(card).toHaveCount(0);
  await train(page);
  await expect(title(page)).toHaveText('DRAUPNIR + VALHALLA');
  await expect(page.getByText(/Two sessions, mixed · about \d+ min/)).toBeVisible();
  await expect(page.getByText(/^A1 · alternate with/)).toBeVisible();

  const first = page.locator('.ex').first();
  await first.getByRole('button', { name: 'Set 1' }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(first.getByRole('button', { name: 'Set 1' })).toHaveAttribute('aria-pressed', 'true');
  // Closed and opened again: the pair and the set are still there.
  await page.reload();
  await expect(title(page)).toHaveText('DRAUPNIR + VALHALLA');
  await expect(first.getByRole('button', { name: 'Set 1' })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'Finish session' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Not ticked')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Did them', exact: true }).click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Both sessions done')).toBeVisible();
  await expect(page.getByText('Skipped this week')).toHaveCount(0);

  await page.goto('./#/mind');
  await page.goto('./#/train');
  await expect(page.getByText('Both sessions done')).toBeVisible();
  await clean();
});

test('a second session can be picked for a day ahead, and undone', async ({ page }) => {
  const clean = watch(page);
  await page.clock.setFixedTime(new Date('2026-10-20T07:30:00'));
  await setup(page);
  await checkIn(page);
  await train(page);
  const friday = page.locator('summary', { hasText: 'Fri' });
  await friday.click();
  await page.getByRole('button', { name: 'Add a second session' }).click();
  const sheet = page.getByRole('dialog', { name: 'Two sessions on Friday' });
  await sheet.getByRole('button', { name: 'Add VALHALLA' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(friday).toContainText('DRAUPNIR');
  await expect(friday).toContainText('VALHALLA');

  await page.getByRole('button', { name: 'Change the second session' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Undo the last change to this week' }).click();
  await expect(friday).not.toContainText('VALHALLA');
  await clean();
});

test('twenty minutes: the exercises to put first, a circuit instead, and the full session back', async ({ page }) => {
  const clean = watch(page);
  await page.clock.setFixedTime(new Date('2026-10-23T07:30:00'));
  await setup(page);
  await checkIn(page);
  await train(page);
  const full = await page.locator('.ex .name').allTextContents();
  await page.getByRole('button', { name: 'Short on time' }).click();
  const sheet = page.getByRole('dialog', { name: 'How long do you have?' });
  await sheet.getByRole('button', { name: '20 min' }).click();
  await expect(sheet.getByRole('button', { name: /^Lifts, about/ })).toContainText('Leaves out');
  await sheet.getByRole('button', { name: /^Lifts, about/ }).click();
  await expect(sheet).toHaveCount(0);
  const short = await page.locator('.ex .name').allTextContents();
  expect(short.length).toBeLessThan(full.length);
  for (const n of short) expect(full).toContain(n);

  await page.getByRole('button', { name: 'Change time' }).click();
  await sheet.getByRole('button', { name: /^HIIT circuit, about/ }).click();
  await expect(page.locator('.band')).toContainText(/HIIT circuit · \d+ min/);
  await page.getByRole('button', { name: 'Start the clock' }).click();
  await expect(page.getByRole('timer')).toContainText('Work');
  await page.getByRole('group', { name: 'Rounds' }).getByRole('button', { name: 'Round 2' }).click();
  await expect(page.getByText(/^Round 3 of/)).toBeVisible();

  // Time after all: the whole session again, with the rounds already done kept.
  await page.getByRole('button', { name: 'Change time' }).click();
  await sheet.getByRole('button', { name: 'Back to the full session' }).click();
  await expect(page.getByRole('button', { name: 'Short on time' })).toBeVisible();
  const again = await page.locator('.ex .name').allTextContents();
  for (const n of full) expect(again).toContain(n);
  await clean();
});

test('time cut short halfway: what is done stays, and finishing asks about the rest', async ({ page }) => {
  const clean = watch(page);
  await page.clock.setFixedTime(new Date('2026-10-23T07:30:00'));
  await setup(page);
  await checkIn(page);
  await train(page);
  const name = await page.locator('.ex .name').first().innerText();
  await page.getByRole('checkbox', { name: `${name} done` }).click();
  await expect(page.getByRole('checkbox', { name: `${name} done` })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Short on time' }).click();
  const sheet = page.getByRole('dialog', { name: 'How long do you have?' });
  await sheet.getByRole('button', { name: '20 min' }).click();
  await expect(sheet).toContainText('sets already done stay');
  await sheet.getByRole('button', { name: /^Lifts, about/ }).click();
  await expect(page.getByText('Done earlier · 1 exercise')).toBeVisible();

  await page.getByRole('button', { name: 'Finish session' }).click();
  const how = page.getByRole('dialog', { name: 'How was it?' });
  await expect(how.getByText('Not ticked')).toBeVisible();
  await how.getByRole('button', { name: 'Skipped them' }).click();
  await how.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Session done')).toBeVisible();
  // Only what was ticked is on record.
  await expect(page.locator('.ex .name')).toHaveText([name]);
  await clean();
});

test('leaving a past day keeps the app running', async ({ page }) => {
  const clean = watch(page);
  await page.clock.setFixedTime(new Date('2026-10-22T08:00:00'));
  await setup(page);
  await page.goto('./#/today/2026-10-20');
  await expect(page.getByText('Tuesday 20 October')).toBeVisible();
  for (const tab of ['Train', 'Log', 'Stats', 'Mind', 'Today']) {
    await page.goto('./#/today/2026-10-20');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: tab }).click();
    await expect(page.getByRole('heading', { name: tab, exact: true }).first()).toBeVisible();
  }
  await clean();
});

// ---------------------------------------------------------------- what a day keeps

/** Monday and Tuesday trained, Wednesday missed; Thursday morning, checked in, with both sessions chosen. */
async function bothOnThursday(page: Page) {
  await page.clock.setFixedTime(new Date('2026-10-19T07:30:00'));
  await setup(page);
  await page.clock.setFixedTime(new Date('2026-10-22T08:00:00'));
  await page.goto('./#/today/2026-10-19');
  await page.reload();
  for (const name of ['BLADES', 'LEVIATHAN']) {
    const session = page.getByRole('checkbox', { name: new RegExp(name) });
    await session.click();
    await expect(session).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: 'Next day' }).click();
  }
  await today(page);
  await checkIn(page);
  await train(page);
  await page.getByRole('button', { name: 'Second session' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add GUARDIAN' }).click();
  await expect(title(page)).toHaveText('GUARDIAN + SPARTAN');
}

const CARRY = "Farmer's Carry";
const NECK = 'Neck Flexion + Extension';
const rowOf = (page: Page, name: string) => page.locator('.ex').filter({ has: page.getByText(name, { exact: true }) }).last();
const dots = (page: Page, name: string) => rowOf(page, name).getByRole('group', { name: 'Sets' }).getByRole('button');
const weekday = (page: Page, day: string) => page.locator('summary').filter({ has: page.getByText(day, { exact: true }) });

/** Every set tapped before the screen has caught up with the first tap. */
const tapAll = (page: Page, name: string) => dots(page, name).evaluateAll((all) => all.forEach((d) => (d as HTMLElement).click()));

async function allTicked(page: Page, name: string) {
  for (const d of await dots(page, name).all()) await expect(d).toHaveAttribute('aria-pressed', 'true');
}

/** The first exercise of the other session on the list, one that takes a weight. */
async function firstLift(page: Page): Promise<string> {
  const names = await page.locator('.ex').filter({ has: page.getByRole('button', { name: 'Heavier' }) }).locator('.name').allTextContents();
  return names.find((n) => !/Carry|Pinch|Neck|Cable/.test(n)) as string;
}

async function finish(page: Page, answer: 'Did them' | 'Skipped them') {
  await page.getByRole('button', { name: /^Finish/ }).click();
  const sheet = page.getByRole('dialog', { name: 'How was it?' });
  await sheet.getByRole('button', { name: answer, exact: true }).click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toHaveCount(0);
}

test('two sessions: every tap and weight is kept, both are on record, and a later check-in changes nothing', async ({ page }) => {
  const clean = watch(page);
  await bothOnThursday(page);
  const lift = await firstLift(page);
  for (const name of [lift, CARRY]) {
    await tapAll(page, name);
    await allTicked(page, name);
    // The weight after the last set, as it is often done.
    await rowOf(page, name).getByLabel(`${name} weight`).fill('62.5');
    await rowOf(page, name).getByLabel(`${name} weight`).blur();
  }
  await page.waitForTimeout(900);
  await page.reload();
  for (const name of [lift, CARRY]) {
    await allTicked(page, name);
    await expect(rowOf(page, name).getByLabel(`${name} weight`)).toHaveValue('62.5');
  }

  // One exercise of each session is enough for both to count.
  await finish(page, 'Skipped them');
  await expect(page.getByText('Both sessions done')).toBeVisible();
  const kept = await page.locator('.ex .name').allTextContents();
  expect(kept.sort()).toEqual([lift, CARRY].sort());
  await expect(weekday(page, 'Thu')).toContainText('SPARTAN');
  await expect(weekday(page, 'Thu')).toContainText('GUARDIAN');
  await expect(weekday(page, 'Thu').getByLabel('done')).toBeVisible();
  await expect(weekday(page, 'Wed')).toContainText('done Thu');

  // A bad night written down afterwards is for the next days, not for what was trained.
  await today(page);
  await page.getByRole('button', { name: 'Edit' }).first().click();
  await page.getByLabel('Sleep hours').fill('4');
  await page.getByLabel('Garmin sleep score').fill('30');
  await page.getByRole('group', { name: 'Energy, 1 to 5' }).getByRole('button', { name: '1', exact: true }).click();
  await page.getByRole('button', { name: 'Save check-in' }).click();
  await train(page);
  await expect(page.getByText('Both sessions done')).toBeVisible();
  expect((await page.locator('.ex .name').allTextContents()).sort()).toEqual(kept);
  for (const name of [lift, CARRY]) await expect(rowOf(page, name).getByLabel(`${name} weight`)).toHaveValue('62.5');
  await clean();
});

test('only one of two sessions done: the week names the other, and the day after it can be put right', async ({ page }) => {
  const clean = watch(page);
  await bothOnThursday(page);
  const lift = await firstLift(page);
  await tapAll(page, CARRY);
  await allTicked(page, CARRY);
  await finish(page, 'Skipped them');
  await expect(page.getByText('GUARDIAN done').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Finish SPARTAN' })).toBeVisible();
  await expect(weekday(page, 'Thu')).toContainText(/SPARTAN.*GUARDIAN done/);

  await page.clock.setFixedTime(new Date('2026-10-23T08:00:00'));
  await page.reload();
  await expect(weekday(page, 'Thu')).toContainText('SPARTAN missed');
  await today(page);
  await page.getByRole('button', { name: /^Thursday 22 October/ }).click();
  await expect(page.getByText('Only GUARDIAN done')).toBeVisible();
  await page.getByRole('button', { name: 'Did SPARTAN too?' }).click();
  await expect(page.getByText('Both done')).toBeVisible();

  // None of its sets were ticked: all of them count. The weight used, and an exercise skipped by mistake, are added here.
  await page.getByText(/^Sets and weights/).click();
  await allTicked(page, lift);
  await expect(dots(page, NECK).first()).toHaveAttribute('aria-pressed', 'false');
  await tapAll(page, NECK);
  await rowOf(page, lift).getByLabel(`${lift} weight`).fill('62.5');
  await rowOf(page, lift).getByLabel(`${lift} weight`).blur();
  await page.waitForTimeout(900);
  await page.reload();
  await page.getByText(/^Sets and weights/).click();
  for (const name of [lift, CARRY, NECK]) await allTicked(page, name);
  await expect(rowOf(page, lift).getByLabel(`${lift} weight`)).toHaveValue('62.5');

  await train(page);
  await expect(weekday(page, 'Thu').getByLabel('done')).toBeVisible();
  await expect(weekday(page, 'Thu')).not.toContainText('missed');
  await clean();
});

test('an ordinary day: a weight typed after the sets, or without any, is kept', async ({ page }) => {
  const clean = watch(page);
  await page.clock.setFixedTime(new Date('2026-10-22T07:30:00'));
  await setup(page);
  await checkIn(page);
  await train(page);
  const names = await page.locator('.ex').filter({ has: page.getByRole('button', { name: 'Heavier' }) }).locator('.name').allTextContents();
  const [first, second] = names;
  await tapAll(page, first);
  await allTicked(page, first);
  for (const name of [first, second]) {
    await rowOf(page, name).getByLabel(`${name} weight`).fill('62.5');
    await rowOf(page, name).getByLabel(`${name} weight`).blur();
  }
  await page.waitForTimeout(900);
  await page.reload();
  for (const name of [first, second]) await expect(rowOf(page, name).getByLabel(`${name} weight`)).toHaveValue('62.5');
  await page.getByRole('button', { name: 'Finish session' }).click();
  await page.getByRole('dialog', { name: 'How was it?' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Session done')).toBeVisible();
  for (const name of [first, second]) await expect(rowOf(page, name).getByLabel(`${name} weight`)).toHaveValue('62.5');
  await clean();
});
