import { account, api, courtFixture, data, expect, futureDate, skipOwnerWelcome, test } from './fixtures';

test('owner sets up a venue, adds a court, edits its price and switches maintenance', async ({ actor }) => {
  const owner = await actor('court_owner', 'Owner');
  const venueName = account('Owner venue').displayName;
  await owner.goto('/');
  await expect(owner).toHaveURL(/\/owner\/onboarding$/);
  await owner.getByPlaceholder('VD: Sân Cầu Lông ABC').fill(venueName);
  await owner.getByPlaceholder('0912...').fill('0901234567');
  await owner.getByPlaceholder('VD: 123 Đường Số 4').fill('1 Nguyen Hue');
  await owner.getByText('-- Chọn Quận/Huyện --', { exact: true }).click();
  await owner.getByText('Quận 1', { exact: true }).click();
  await owner.getByRole('button', { name: 'Hoàn tất Thiết lập' }).click();
  await expect(owner).toHaveURL(/\/owner\/dashboard$/);
  await expect(owner.getByText(venueName, { exact: true })).toBeVisible();
  await owner.getByRole('button', { name: 'Bắt Đầu Ngày Mới' }).click();

  await owner.goto('/owner/courts');
  await owner.getByRole('button', { name: 'Thêm sân mới', exact: true }).click();
  await owner.getByPlaceholder('VD: Sân số 1').fill('Court A');
  await owner.getByPlaceholder('VD: 150000').fill('100000');
  await owner.getByRole('button', { name: 'Lưu lại', exact: true }).click();
  await expect(owner.getByRole('heading', { name: 'Court A' })).toBeVisible();
  await owner.getByTitle('Chỉnh sửa sân').click();
  await owner.getByPlaceholder('VD: 150000').fill('120000');
  await owner.getByRole('button', { name: '+ Thêm', exact: true }).click();
  await owner.getByRole('button', { name: 'Lưu lại', exact: true }).click();
  await expect(owner.getByRole('heading', { name: 'Chỉnh sửa sân' })).toBeHidden();
  await owner.getByRole('button', { name: 'Đang hoạt động', exact: true }).click();
  await expect(owner.getByRole('button', { name: 'Đang bảo trì', exact: true })).toBeVisible();
  expect((await data(await owner.request.get(api('/owner/courts'))))[0]).toMatchObject({
    name: 'Court A', pricePerHour: 120_000, status: 'MAINTENANCE',
    pricingConfigs: [expect.objectContaining({ startTime: '17:00', endTime: '22:00' })],
  });
});

test('owner blocks the schedule, checks bookings and notifies a player', async ({ actor }) => {
  const owner = await actor('court_owner', 'Owner');
  const player = await actor();
  const { venue, court } = await courtFixture(owner);
  await skipOwnerWelcome(owner);
  await owner.goto('/owner/schedule');
  await expect(owner.getByRole('heading', { name: 'Lưới Lịch (Schedule)' })).toBeVisible();
  await owner.getByRole('button', { name: 'Hôm nay', exact: true }).locator('..').getByRole('button').last().click();
  await owner.getByTitle('Click để thêm lịch Offline').nth(4).click();
  await owner.getByPlaceholder('VD: Khách lẻ vãng lai, Dọn vệ sinh...').fill('Offline maintenance');
  const blocked = owner.waitForResponse(response => response.url() === api('/owner/schedule/block'));
  await owner.getByRole('button', { name: 'Lưu lại', exact: true }).click();
  const slot = await data(await blocked);
  await expect(owner.getByTitle(/Khách Offline \/ Bảo trì/)).toBeVisible();
  expect(slot.notes).toBe('Offline maintenance');
  const conflict = await player.request.post(api('/bookings'), { data: {
    courtId: venue._id, subCourtId: court._id, date: slot.date.slice(0, 10), startTime: slot.startTime, endTime: slot.endTime,
  } });
  expect(conflict.status()).toBe(409);

  const result = await data(await player.request.post(api('/bookings'), { data: {
    courtId: venue._id, subCourtId: court._id, date: futureDate(2), startTime: '17:00', endTime: '18:00',
  } }));
  await owner.goto('/owner/bookings');
  await expect(owner.getByRole('row').filter({ hasText: '17:00 - 18:00' })).toBeVisible();
  await owner.goto('/owner/dashboard');
  const recent = owner.getByText(/Court 1.*17:00/);
  await recent.click();
  await expect(owner.getByRole('heading', { name: `Quản lý Đơn ${result.bookingCode}` })).toBeVisible();
  await owner.getByPlaceholder('Ghi chú về khách hàng, yêu cầu đặc biệt...').fill('Bring two rackets');
  const saved = owner.waitForResponse(response => response.url() === api(`/owner/bookings/${result.bookings[0]._id}`));
  await owner.getByRole('button', { name: 'Lưu Thay Đổi' }).click();
  expect((await saved).ok()).toBe(true);
  await expect(owner.getByRole('heading', { name: `Quản lý Đơn ${result.bookingCode}` })).toBeHidden();
  await recent.click();
  await owner.getByPlaceholder('Nhập thêm lời nhắn (không bắt buộc)...').fill('Welcome to the court');
  const notified = owner.waitForResponse(response => response.url() === api(`/owner/bookings/${result.bookings[0]._id}/notify`));
  await owner.getByRole('button', { name: 'Gửi Thông Báo' }).click();
  expect((await notified).ok()).toBe(true);
  await player.goto('/notifications');
  await expect(player.getByText(/Welcome to the court/)).toBeVisible();
});

test('owner creates, updates and deletes expenses and edits venue settings', async ({ actor }) => {
  const owner = await actor('court_owner');
  await courtFixture(owner);
  await skipOwnerWelcome(owner);
  await owner.goto('/owner/expenses');
  await owner.getByRole('button', { name: 'Thêm Khoản Chi' }).click();
  await owner.getByPlaceholder('Ví dụ: 1000000').fill('450000');
  await owner.getByPlaceholder('Thanh toán tiền điện tháng này...').fill('Court supplies');
  await owner.getByRole('button', { name: 'Thêm mới', exact: true }).click();
  const row = owner.getByRole('row').filter({ hasText: 'Court supplies' });
  await expect(row).toBeVisible();
  await row.getByRole('button').first().click();
  await owner.getByPlaceholder('Ví dụ: 1000000').fill('550000');
  await owner.getByRole('button', { name: 'Cập nhật', exact: true }).click();
  await expect(row).toContainText(/550[.\s]000/);
  owner.once('dialog', dialog => dialog.accept());
  await row.getByRole('button').last().click();
  await expect(row).toHaveCount(0);
  expect(await data(await owner.request.get(api('/owner/expenses')))).toHaveLength(0);

  await owner.goto('/owner/settings');
  await owner.getByPlaceholder('Tên của bạn').fill('Updated Owner');
  await owner.getByRole('button', { name: 'Lưu Hồ Sơ' }).click();
  await expect.poll(async () => (await data(await owner.request.get(api('/auth/profile')))).displayName).toBe('Updated Owner');
  await owner.getByRole('button', { name: 'Cài đặt cơ sở' }).click();
  await owner.getByPlaceholder('VD: Sân Cầu Lông ABC').fill('Updated Venue');
  await owner.getByRole('button', { name: 'Lưu Cài Đặt Cơ Sở' }).click();
  await expect.poll(async () => (await data(await owner.request.get(api('/owner/venue')))).name).toBe('Updated Venue');
});
