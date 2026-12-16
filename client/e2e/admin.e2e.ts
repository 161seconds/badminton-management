import type { Page } from '@playwright/test';
import { account, api, courtFixture, data, expect, futureDate, password, register, skipOwnerWelcome, test } from './fixtures';

async function fillVoucher(page: Page, code: string, placeholder: string) {
  await page.getByPlaceholder(placeholder).fill(code);
  await page.getByText('Mức giảm', { exact: true }).locator('..').locator('input').fill('10');
  await page.getByPlaceholder('50000').fill('50000');
  await page.getByPlaceholder('100', { exact: true }).fill('10');
  await page.getByPlaceholder('0', { exact: true }).fill('1');
}

test('admin dashboard and moderation honor roles, resolve support reports and unban a player', async ({ actor, page }) => {
  const admin = await actor('admin', 'Admin');
  const details = account();
  const player = await register(page, details);
  expect((await page.request.get(api('/admin/dashboard'))).status()).toBe(403);
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/owner/dashboard');
  await expect(page).toHaveURL(/\/$/);

  await page.goto('/support');
  await page.getByPlaceholder('Mô tả chi tiết vấn đề bạn đang gặp phải...').fill('Booking receipt missing');
  const reported = page.waitForResponse(response => response.url() === api('/reports'));
  await page.locator('form button[type=submit]').click();
  const report = await data(await reported);
  await expect(page.getByText(/Phản hồi đã được gửi đến ban quản trị/)).toBeVisible();

  await admin.goto('/');
  await expect(admin).toHaveURL(/\/admin$/);
  await expect(admin.getByRole('button', { name: 'Quản lý Voucher' })).toBeVisible();
  const reports = await data(await admin.request.get(api('/admin/reports?status=pending')));
  expect(reports).toEqual(expect.arrayContaining([expect.objectContaining({ _id: report._id })]));
  const resolved = await data(await admin.request.put(api(`/admin/reports/${report._id}`), {
    data: { resolution: 'Receipt recovered', status: 'resolved' },
  }));
  expect(resolved.status).toBe('resolved');

  await data(await admin.request.post(api(`/admin/users/${player._id}/ban`), { data: { reason: 'E2E moderation' } }));
  expect((await page.request.get(api('/auth/profile'))).status()).toBe(401);
  const login = () => page.request.post(api('/auth/login'), { data: { email: details.email, password } });
  expect((await login()).status()).toBe(401);
  await data(await admin.request.post(api(`/admin/users/${player._id}/unban`)));
  expect((await data(await login())).user.status).toBe('active');
});

test('admin inspects the booking queue and suspends a court from new bookings', async ({ actor }) => {
  const owner = await actor('court_owner');
  const player = await actor();
  const admin = await actor('admin');
  const { venue, court } = await courtFixture(owner);
  const request = { courtId: venue._id, subCourtId: court._id, date: futureDate(2), startTime: '08:00', endTime: '09:00' };
  const booking = await data(await player.request.post(api('/bookings'), { data: request }));
  const queue = await data(await admin.request.get(api('/admin/bookings?status=pending_payment')));
  expect(queue).toEqual(expect.arrayContaining([expect.objectContaining({ bookingCode: booking.bookingCode })]));
  const suspended = await data(await admin.request.put(api(`/admin/courts/${court._id}/status`), { data: { status: 'inactive' } }));
  expect(suspended.status).toBe('inactive');
  expect((await player.request.post(api('/bookings'), { data: { ...request, startTime: '12:00', endTime: '13:00' } })).status()).toBe(400);
});

test('admin can approve an owner application and the applicant opens their owner dashboard', async ({ actor }) => {
  const applicant = await actor();
  const admin = await actor('admin');
  const application = await data(await applicant.request.post(api('/owner-applications'), { data: {
    courtName: 'Applicant Court', courtAddress: { street: '1 Nguyen Hue', ward: 'Ben Nghe', district: 'Quận 1', fullAddress: '1 Nguyen Hue, Quận 1' },
    courtLocation: { lat: 10.775, lng: 106.701 }, sportTypes: ['badminton'], identityDocument: 'TEST-DOCUMENT', courtPhotos: [],
  } }));
  const applications = await data(await applicant.request.get(api('/owner-applications/my')));
  expect(applications[0]).toMatchObject({ _id: application._id, status: 'pending' });
  const approved = await data(await admin.request.put(api(`/admin/applications/${application._id}`), {
    data: { status: 'approved', reviewNotes: 'E2E approval' },
  }));
  expect(approved.status).toBe('approved');
  await skipOwnerWelcome(applicant);
  await applicant.goto('/');
  await expect(applicant).toHaveURL(/\/owner\/dashboard$/);
  await expect(applicant.getByText('Applicant Court', { exact: true })).toBeVisible();
});

test('owner requests a voucher, admin approves it, then creates a global voucher', async ({ actor }) => {
  const owner = await actor('court_owner');
  const admin = await actor('admin');
  const { venue } = await courtFixture(owner);
  const ownerCode = account('OWNER').displayName.replace(' ', '').toUpperCase();
  const globalCode = account('GLOBAL').displayName.replace(' ', '').toUpperCase();
  await skipOwnerWelcome(owner);
  await owner.goto('/owner/vouchers');
  await owner.getByRole('button', { name: 'Xin cấp mã mới' }).click();
  await fillVoucher(owner, ownerCode, 'VD: KHUYENMAI20');
  await owner.getByRole('button', { name: 'Gửi yêu cầu' }).click();
  await expect(owner.getByRole('heading', { name: ownerCode })).toBeVisible();
  expect((await data(await owner.request.get(api('/vouchers/owner/me'))))[0].status).toBe('PENDING');
  const validate = () => owner.request.post(api('/vouchers/validate'), { data: { code: ownerCode, venueId: venue._id, totalAmount: 100_000 } });
  expect((await validate()).status()).toBe(400);

  await admin.goto('/admin/vouchers');
  await admin.getByPlaceholder('Tìm kiếm mã voucher...').fill(ownerCode);
  await admin.getByRole('button', { name: 'Duyệt', exact: true }).click();
  await expect(admin.getByText('Đã duyệt mã', { exact: true })).toBeVisible();
  expect((await data(await validate())).discountAmount).toBe(10_000);

  await admin.getByRole('button', { name: 'Tạo mã Global' }).click();
  await fillVoucher(admin, globalCode, 'VD: SHUTTLE50');
  await admin.getByRole('button', { name: 'Tạo mới', exact: true }).click();
  await admin.getByPlaceholder('Tìm kiếm mã voucher...').fill(globalCode);
  await expect(admin.getByRole('heading', { name: globalCode })).toBeVisible();
  const vouchers = await data(await admin.request.get(api('/vouchers/admin/all')));
  expect(vouchers).toEqual(expect.arrayContaining([expect.objectContaining({ code: globalCode, status: 'APPROVED' })]));
});
