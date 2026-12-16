import { fileURLToPath } from 'node:url';
import { webOrigin } from './environment';
import { account, api, courtFixture, data, expect, futureDate, test } from './fixtures';

test('guest finds a court by sport and keyword, then opens booking from the map', async ({ actor, page }) => {
  const owner = await actor('court_owner');
  const { venue } = await courtFixture(owner);
  await page.goto('/search');
  const search = page.getByPlaceholder('Tìm theo tên sân, khu vực...');
  await search.fill(venue.name);
  await expect(page.getByRole('heading', { name: venue.name })).toBeVisible();
  await page.getByRole('button', { name: 'Pickleball', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Không tìm thấy sân nào' })).toBeVisible();
  await page.getByRole('button', { name: 'Cầu lông', exact: true }).click();
  await expect(page.getByRole('heading', { name: venue.name })).toBeVisible();

  await page.context().grantPermissions(['geolocation'], { origin: webOrigin });
  await page.context().setGeolocation({ latitude: 10.774, longitude: 106.7 });
  const sdk = new URL('../node_modules/@vietmap/vietmap-gl-js/dist/', import.meta.url);
  await page.route(/^https:\/\/unpkg\.com\/@vietmap\/vietmap-gl-js@[^/]+\/dist\/vietmap-gl\.(js|css)$/, route => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1)!;
    return route.fulfill({ path: fileURLToPath(new URL(name, sdk)) });
  });
  await page.route('https://maps.vietmap.vn/**', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background' }] },
  }));
  await page.route('https://router.project-osrm.org/**', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: { routes: [{ distance: 1200, duration: 240, geometry: { type: 'LineString', coordinates: [[106.7, 10.774], [106.701, 10.775]] } }] },
  }));
  await page.goto('/map');
  const nearby = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/courts/search' && url.searchParams.get('sortBy') === 'distance';
  });
  await page.getByRole('button', { name: 'Sân gần tôi', exact: true }).click();
  expect(await data(await nearby)).toEqual(expect.arrayContaining([expect.objectContaining({ _id: venue._id, distance: expect.any(Number) })]));
  const mapSearch = page.getByPlaceholder('Tìm sân trên bản đồ...');
  await mapSearch.fill(venue.name);
  const card = page.getByRole('heading', { name: venue.name, exact: true });
  await card.click();
  await page.getByRole('button', { name: 'ĐƯỜNG ĐI', exact: true }).click();
  await expect(page.getByText('Khoảng cách: 1.2 km')).toBeVisible();
  await page.getByRole('button', { name: 'BẮT ĐẦU', exact: true }).click();
  await page.getByRole('button', { name: 'THOÁT', exact: true }).click();
  await page.getByRole('button', { name: 'ĐẶT LỊCH', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lịch & Giờ chơi' })).toBeVisible();
});

test('rules, exercise instructions and the demo leaderboard are usable', async ({ page }) => {
  await page.goto('/rules');
  await expect(page.getByRole('heading', { name: /Rally Point/ })).toBeVisible();
  await page.getByRole('button', { name: 'Pickleball', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Two-Bounce Rule/ })).toBeVisible();
  await page.goto('/supplementary');
  await page.getByRole('button', { name: 'Thể Lực', exact: true }).click();
  await page.getByRole('heading', { name: 'Di chuyển 6 góc sân (Footwork)' }).click();
  await expect(page.getByText('Bắt đầu từ giữa sân.', { exact: true })).toBeVisible();
  await page.goto('/match-leaderboard');
  await expect(page.getByRole('heading', { name: 'Ghi nhận Trận đấu' })).toBeVisible();
  await page.getByPlaceholder(/Nhập theo cú pháp/).fill('Bao Minh Hai Nam; 21-15; 50k');
  await page.locator('form button[type=submit]').click();
  await expect(page.getByText(/Gửi API: Bao Minh Hai Nam/)).toBeVisible();
});

test('news filters articles returned by the RSS provider fixture', async ({ page }) => {
  await page.route('https://api.rss2json.com/**', route => {
    const feed = new URL(route.request().url()).searchParams.get('rss_url');
    const title = feed?.includes('pickleball') ? 'Tin Pickleball E2E' : feed?.includes('cau-long') ? 'Tin cầu lông E2E' : '';
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        status: 'ok',
        items: title ? [{ guid: title, title, description: 'Local test article', link: 'https://example.test/article' }] : [],
      },
    });
  });
  await page.goto('/news');
  await expect(page.getByRole('heading', { name: 'Tin cầu lông E2E' })).toBeVisible();
  await page.getByRole('button', { name: 'Pickleball', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tin Pickleball E2E' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tin cầu lông E2E' })).toHaveCount(0);
});

test('AI Coach displays backend unavailability, then renders a fixture reply and suggestions', async ({ page }) => {
  await page.goto('/aicoach');
  const input = page.getByPlaceholder('Nhập câu hỏi về cầu lông...');
  const send = input.locator('../..').getByRole('button');
  const unavailable = page.waitForResponse(response => response.url() === api('/ask-coach') && response.request().method() === 'POST');
  await input.fill('Cách giao cầu?');
  await send.click();
  expect((await unavailable).status()).toBe(503);
  await expect(page.getByText(/Lỗi kết nối/)).toBeVisible();

  await page.route(api('/ask-coach'), async route => {
    const response = await route.fetch();
    await route.fulfill({ response, status: 200, json: {
      reply: 'Giữ vợt thả lỏng.', suggestions: ['Cách cầm vợt?'],
    } });
  });
  await input.fill('Tập giao cầu thế nào?');
  await send.click();
  await expect(page.getByText('Giữ vợt thả lỏng.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cách cầm vợt?' })).toBeVisible();
});

test('public events API exposes an active event and validates its voucher conditions', async ({ actor, page }) => {
  const organizer = await actor();
  const title = account('Event').displayName;
  const code = title.replace(' ', '').toUpperCase();
  const event = await data(await organizer.request.post(api('/events'), { data: {
    title, description: 'E2E sporting event', type: 'voucher', startDate: futureDate(-1), endDate: futureDate(2),
    voucher: { code, type: 'percentage', value: 10, minBookingAmount: 100_000, usageLimit: 10 },
  } }));
  expect(await data(await page.request.get(api('/events?type=voucher')))).toEqual(expect.arrayContaining([expect.objectContaining({ _id: event._id })]));
  expect((await data(await page.request.get(api(`/events/${event._id}`)))).title).toBe(title);
  const validate = (bookingAmount: number) => page.request.post(api('/events/validate-voucher'), { data: { code, bookingAmount } });
  expect((await validate(10_000)).status()).toBe(400);
  expect((await data(await validate(100_000))).discount).toBe(10_000);
});
