import { randomUUID } from 'node:crypto';
import { test as base, expect, type APIResponse, type BrowserContext, type Page, type Response } from '@playwright/test';
import { api, mongo } from './environment';

export { api, expect, mongo };
export const password = 'Playwright123!';
export const account = (label = 'Player') => {
  const id = randomUUID().slice(0, 8);
  return { displayName: `${label} ${id}`, email: `e2e-${id}@example.test`, password };
};

export async function data(response: APIResponse | Response) {
  const result = await response.json();
  expect(response.ok(), `${response.status()} ${response.url()} ${JSON.stringify(result)}`).toBe(true);
  expect(result.success).toBe(true);
  return result.data;
}

export async function register(page: Page, details = account(), role = 'user') {
  const { user } = await data(await page.request.post(api('/auth/register'), { data: details }));
  if (role !== 'user') {
    await mongo(`const result = db.users.updateOne({_id: ObjectId(${JSON.stringify(user._id)})}, {$set: {role: ${JSON.stringify(role)}}}); if (result.modifiedCount !== 1) quit(1);`);
  }
  return user;
}

export async function courtFixture(owner: Page, label = 'E2E Court') {
  const name = account(label).displayName;
  const venue = await data(await owner.request.post(api('/owner/venue'), { data: {
    name,
    sports: ['BADMINTON'],
    address: { street: '1 Nguyen Hue', state: 'Quận 1', city: 'Hồ Chí Minh', countryCode: 'VN' },
    location: { type: 'Point', coordinates: [106.701, 10.775] },
    contact: { phone: '0901234567' },
  } }));
  const court = await data(await owner.request.post(api('/owner/courts'), { data: {
    name: 'Court 1', sportType: 'BADMINTON', surfaceType: 'WOOD', pricePerHour: 100_000,
  } }));
  return { venue, court };
}

export function futureDate(days = 1) {
  return new Date(Date.now() + (days * 24 + 7) * 3_600_000).toISOString().slice(0, 10);
}

export async function browserReady(page: Page, onboarding = false) {
  await page.addInitScript((clearOnboarding) => {
    sessionStorage.setItem('splashShown', 'true');
    if (!clearOnboarding) localStorage.setItem('hasOnboarded', 'true');
  }, onboarding);
}

export async function skipOwnerWelcome(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem('owner_welcome_shown', 'true'));
}

export const test = base.extend<{ actor: (role?: string, label?: string) => Promise<Page> }>({
  context: async ({ context }, use) => {
    await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
    await use(context);
  },
  page: async ({ page }, use) => {
    await browserReady(page);
    await use(page);
  },
  actor: async ({ browser, contextOptions, baseURL, locale, timezoneId, reducedMotion }, use) => {
    const contexts: BrowserContext[] = [];
    try {
      await use(async (role = 'user', label = 'Player') => {
        const context = await browser.newContext({ ...contextOptions, baseURL, locale, timezoneId, reducedMotion });
        contexts.push(context);
        await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
        const page = await context.newPage();
        await browserReady(page);
        await register(page, account(label), role);
        return page;
      });
    } finally {
      await Promise.all(contexts.map(context => context.close()));
    }
  },
});
