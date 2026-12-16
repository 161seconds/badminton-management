import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import { account, api, browserReady, data, expect, mongo, password, register, test } from './fixtures';

async function login(page: Page, email: string, secret = password) {
  await page.locator('form input[type=email]').fill(email);
  await page.locator('form input[type=password]').fill(secret);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
}

test('first visit completes personalization and the guided tour on mobile', async ({ context }) => {
  const page = await context.newPage();
  await browserReady(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Bắt đầu', exact: true }).click();
  for (const title of ['Đặt sân dễ dàng', 'Cập nhật real-time', 'Tìm bạn chơi']) {
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Tiếp theo', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cá nhân hóa' })).toBeVisible();
  await page.getByRole('button', { name: 'Cầu lông', exact: true }).click();
  await page.getByRole('button', { name: /Mới chơi \(Y\)/ }).click();
  await page.getByRole('button', { name: 'Tiếp theo', exact: true }).click();
  await page.getByRole('button', { name: 'Bắt đầu khám phá' }).click();
  for (const _ of [1, 2]) await page.getByRole('button', { name: 'Tiếp', exact: true }).click();
  await page.getByRole('button', { name: 'Xong', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Bắt đầu', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('userPreferences')!)))
    .toMatchObject({ sports: ['badminton'], skillLevel: 'y' });
});

test('register, refresh the cookie session, log out and reject the wrong password', async ({ page }) => {
  const player = account();
  await page.goto('/chat');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await page.locator('form input[type=text]').fill(player.displayName);
  await page.locator('form input[type=tel]').fill('0901234567');
  await page.locator('form input[type=email]').fill(player.email);
  await page.locator('form input[type=password]').fill('weak');
  await page.getByRole('button', { name: 'Đăng ký', exact: true }).click();
  await expect(page.getByText('Mật khẩu phải dài ít nhất 8 ký tự')).toBeVisible();
  await page.locator('form input[type=password]').fill(password);
  await page.getByRole('button', { name: 'Đăng ký', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.context().clearCookies({ name: 'accessToken' });
  const refreshed = page.waitForResponse(response => response.url() === api('/auth/refresh-token') && response.ok());
  await page.goto('/profile');
  await refreshed;
  await expect(page.getByRole('heading', { name: player.displayName })).toBeVisible();
  await page.getByRole('button', { name: 'Đăng xuất tài khoản' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.context().cookies()).map(cookie => cookie.name)).not.toContain('refreshToken');
  await login(page, player.email, 'WrongPassword123!');
  await expect(page.getByText('Email hoặc mật khẩu không chính xác')).toBeVisible();
  await login(page, player.email);
  await expect(page).toHaveURL(/\/$/);
});

test('profile edits and notification settings persist across reloads', async ({ page }) => {
  await register(page);
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }).click();
  await page.getByPlaceholder('Tên hiển thị').fill('Playwright Profile');
  await page.getByPlaceholder('Số điện thoại').fill('0912345678');
  await page.getByRole('button', { name: 'Lưu lại' }).click();
  await expect(page.getByText('Cập nhật hồ sơ thành công!')).toBeVisible();
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Playwright Profile' })).toBeVisible();
  await page.getByRole('button', { name: 'Cài đặt', exact: true }).click();
  const updated = page.waitForResponse(response => response.url() === api('/users/profile') && response.request().method() === 'PUT');
  await page.getByText('Thông báo đẩy').locator('..').getByRole('button').click();
  expect((await updated).ok()).toBe(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Playwright Profile' })).toBeVisible();
  await page.goto('/edit-profile');
  await expect(page.getByPlaceholder('Số điện thoại')).toHaveValue('0912345678');
  expect((await data(await page.request.get(api('/auth/profile')))).settings.notifications).toBe(false);
});

test('changing the password validates confirmation and revokes the previous session', async ({ page }) => {
  const player = account();
  await register(page, player);
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Cài đặt', exact: true }).click();
  await page.getByRole('button', { name: 'Đổi mật khẩu', exact: true }).click();
  await page.getByPlaceholder('Mật khẩu hiện tại').fill(password);
  await page.getByPlaceholder(/Mật khẩu mới \(/).fill('NewPassword123!');
  await page.getByPlaceholder('Xác nhận mật khẩu mới').fill('Different123!');
  await page.getByRole('button', { name: 'Xác nhận đổi' }).click();
  await expect(page.getByText('Mật khẩu xác nhận không khớp')).toBeVisible();
  await page.getByPlaceholder('Xác nhận mật khẩu mới').fill('NewPassword123!');
  const changed = page.waitForResponse(response => response.url() === api('/auth/change-password'));
  await page.getByRole('button', { name: 'Xác nhận đổi' }).click();
  expect((await changed).ok()).toBe(true);
  expect((await page.request.get(api('/auth/profile'))).status()).toBe(401);
  await expect(page).toHaveURL(/\/login$/);
  await login(page, player.email, 'NewPassword123!');
  await expect(page).toHaveURL(/\/$/);
});

test('OTP API validates a seeded code once and reports unavailable email delivery', async ({ page }) => {
  const { email } = account();
  const send = await page.request.post(api('/auth/request-otp'), { data: { email } });
  expect(send.status()).toBe(503);
  const otp = '345678';
  const hash = createHash('sha256').update(otp).digest('hex');
  await mongo(`db.users.updateOne({email: ${JSON.stringify(email)}}, {$set: {otpCode: '${hash}'}})`);
  const verify = (code: string) => page.request.post(api('/auth/verify-otp'), { data: { email, otp: code } });
  expect((await verify('111111')).status()).toBe(400);
  expect((await data(await verify(otp))).user.email).toBe(email);
  expect((await verify(otp)).status()).toBe(400);
});
