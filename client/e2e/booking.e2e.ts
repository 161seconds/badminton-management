import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { accountNumber } from './environment';
import { account, api, courtFixture, data, expect, futureDate, mongo, test } from './fixtures';

async function openBooking(page: Page, name: string) {
  await page.goto('/search');
  await page.getByPlaceholder('Tìm theo tên sân, khu vực...').fill(name);
  await page.getByRole('heading', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lịch & Giờ chơi' })).toBeVisible();
  await page.getByText('Chọn ngày', { exact: true }).locator('../..').getByRole('button').nth(2).click();
}

async function selectTime(page: Page, start = '08:00', end = '09:00') {
  await page.getByRole('button', { name: start, exact: true }).click();
  await page.getByRole('button', { name: end, exact: true }).click();
  await page.getByRole('button', { name: 'Tiếp tục thanh toán' }).click();
  await expect(page.getByRole('heading', { name: 'Xác nhận & Thanh toán' })).toBeVisible();
}

async function submitBooking(page: Page) {
  const response = page.waitForResponse(response => response.url() === api('/bookings') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Xác nhận đặt sân' }).click();
  return data(await response);
}

test('search, reserve, apply a voucher, reconcile payment and read notifications', async ({ actor, page }) => {
  const owner = await actor('court_owner');
  const admin = await actor('admin');
  const player = await actor();
  const { venue } = await courtFixture(owner);
  const code = `E2E${randomUUID().slice(0, 8).toUpperCase()}`;
  await data(await admin.request.post(api('/vouchers/admin/global'), { data: {
    code, discountType: 'fixed', discountValue: 10_000,
    startDate: futureDate(-1), endDate: futureDate(2), usageLimit: 10,
  } }));

  // A local image stands in for VietQR. Its URL still carries the real amount and booking code.
  await player.route('https://img.vietqr.io/**', route => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5sAAAAASUVORK5CYII=', 'base64'),
  }));
  await openBooking(player, venue.name);
  await selectTime(player);
  const voucher = player.getByPlaceholder('Ví dụ: VANG20, NEWUSER');
  await voucher.fill('UNKNOWN');
  await player.getByRole('button', { name: 'Áp dụng' }).click();
  await expect(player.getByText('Mã giảm giá không hợp lệ hoặc đã hết lượt')).toBeVisible();
  await voucher.fill(code);
  await player.getByRole('button', { name: 'Áp dụng' }).click();
  await expect(player.getByText('Áp dụng mã thành công!')).toBeVisible();
  const booking = await submitBooking(player);
  expect(booking.finalAmount).toBe(90_000);
  const qr = player.getByAltText('VietQR Payment');
  await expect(qr).toHaveAttribute('src', new RegExp(`${accountNumber}.*amount=90000&addInfo=SHUTTLE%20${booking.bookingCode}`));
  await player.getByRole('button', { name: 'Kiểm tra', exact: true }).click();
  await expect(player.getByText(/Hệ thống chưa nhận được giao dịch/)).toBeVisible();

  await openBooking(page, venue.name);
  await expect(page.getByRole('button', { name: '08:00', exact: true })).toBeDisabled();
  const transfer = { accountNumber, content: booking.bookingCode, transferType: 'in', referenceCode: randomUUID() };
  const webhook = (amount: number) => page.request.post(api('/payment/sepay-webhook'), {
    headers: { Authorization: `Apikey ${process.env.SHUTTLESYNC_E2E_WEBHOOK_TOKEN}` },
    data: { ...transfer, transferAmount: amount },
  });
  expect((await webhook(booking.finalAmount - 1)).status()).toBe(400);
  await data(await webhook(booking.finalAmount));
  await data(await webhook(booking.finalAmount));
  await expect(player.getByRole('heading', { name: 'Thanh toán hoàn tất!' })).toBeVisible({ timeout: 15_000 });
  await expect(player).toHaveURL(/\/profile\/history$/);
  await expect(player.getByRole('heading', { name: venue.name })).toBeVisible();
  expect((await player.request.post(api(`/bookings/${booking.bookings[0]._id}/cancel`), {
    data: { reason: 'Test paid cancellation' },
  })).status()).toBe(409);
  await player.goto('/notifications');
  await expect(player.getByRole('heading', { name: 'Thanh toán thành công', exact: true })).toBeVisible();
  const readAll = player.waitForResponse(response => response.url() === api('/notifications/read-all') && response.ok());
  await player.getByRole('button', { name: /đọc tất cả/i }).click();
  await readAll;
  expect((await data(await player.request.get(api('/notifications')))).unreadCount).toBe(0);
});

test('guest cannot book and a player cancels a pending booking from history', async ({ actor, page }) => {
  const owner = await actor('court_owner');
  const { venue } = await courtFixture(owner);
  await openBooking(page, venue.name);
  await page.getByRole('button', { name: '08:00', exact: true }).click();
  await page.getByRole('button', { name: '09:00', exact: true }).click();
  await page.getByRole('button', { name: 'Tiếp tục thanh toán' }).click();
  await expect(page.getByText('Bạn cần đăng nhập để tiếp tục thanh toán!')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Lịch & Giờ chơi' })).toBeHidden();

  const player = await actor();
  await openBooking(player, venue.name);
  await selectTime(player);
  const booking = await submitBooking(player);
  await player.goto('/profile/history');
  await player.getByRole('heading', { name: venue.name }).click();
  await player.getByRole('button', { name: 'Hủy đặt sân', exact: true }).click();
  await player.getByRole('button', { name: 'Đồng ý', exact: true }).click();
  await expect(player.getByText('Hủy đặt sân thành công!')).toBeVisible();
  expect(await data(await player.request.get(api(`/payment/status/${booking.bookingCode}`)))).toEqual({ status: 'cancelled' });
  await player.goto(`/payment/${booking.bookingCode}`);
  await expect(player).toHaveURL(/\/profile\/history$/);
});

test('fixed booking creates four dated reservations under one payment code', async ({ actor }) => {
  const owner = await actor('court_owner');
  const player = await actor();
  const { venue } = await courtFixture(owner);
  await openBooking(player, venue.name);
  await player.getByRole('button', { name: 'Cố Định', exact: true }).click();
  await selectTime(player, '10:00', '11:00');
  const result = await submitBooking(player);
  expect(result.bookingCode).toMatch(/^GRP\d+$/);
  expect(result.bookings).toHaveLength(4);
  expect(new Set(result.bookings.map((booking: { date: string }) => booking.date)).size).toBe(4);
  expect(result.finalAmount).toBe(400_000);
  await player.goto(`/payment/${result.bookingCode}`);
  await expect(player.getByText(`SHUTTLE ${result.bookingCode}`, { exact: true })).toBeVisible();
  await player.clock.setFixedTime(new Date(Date.parse(result.expiresAt) + 1000));
  await player.reload();
  await expect(player.getByRole('heading', { name: 'Hết hạn thanh toán' })).toBeVisible();
  await player.getByRole('button', { name: 'Quay lại trang đặt sân' }).click();
  await expect(player).toHaveURL(/\/profile\/history$/);
});

test('player reviews a completed booking and the owner replies', async ({ actor }) => {
  const owner = await actor('court_owner');
  const player = await actor();
  const { venue, court } = await courtFixture(owner);
  const { bookings: [booking] } = await data(await player.request.post(api('/bookings'), { data: {
    courtId: venue._id, subCourtId: court._id, date: futureDate(2), startTime: '15:00', endTime: '16:00',
  } }));
  // Seed a finished visit so the review case does not depend on calendar time.
  await mongo(`db.bookings.updateOne({_id: ObjectId('${booking._id}')}, {$set: {status: 'completed'}})`);
  await player.goto('/profile/history');
  await player.getByRole('heading', { name: venue.name }).click();
  await player.getByRole('button', { name: /Đánh giá sân/ }).click();
  const reviewForm = player.getByRole('heading', { name: 'Đánh giá trải nghiệm' }).locator('../..');
  await reviewForm.getByRole('button', { name: '', exact: true }).last().click();
  const comment = account('Review').displayName;
  await reviewForm.locator('textarea').fill(comment);
  await reviewForm.getByRole('button', { name: 'GỬI ĐÁNH GIÁ' }).click();
  await expect(reviewForm).toBeHidden();
  const reviews = await data(await player.request.get(api(`/reviews/court/${venue._id}`)));
  const review = reviews.find((item: { comment: string }) => item.comment === comment);
  expect(review.rating).toBe(5);
  await data(await owner.request.post(api(`/reviews/${review._id}/reply`), { data: { comment: 'Cảm ơn bạn đã ghé sân!' } }));
  const updated = await data(await player.request.get(api(`/reviews/court/${venue._id}`)));
  expect(updated.find((item: { _id: string }) => item._id === review._id)).toMatchObject({ reply: { comment: 'Cảm ơn bạn đã ghé sân!' } });
});
