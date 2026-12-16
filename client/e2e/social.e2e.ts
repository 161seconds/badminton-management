import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { accountNumber } from './environment';
import { account, api, courtFixture, data, expect, futureDate, test } from './fixtures';

async function connectFriends(page: Page) {
  await page.goto('/chat');
  await page.getByRole('button', { name: 'Bạn bè', exact: true }).click();
  await page.getByRole('button', { name: 'Kết nối', exact: true }).click();
}

async function sendMessage(page: Page, message: string) {
  const input = page.getByPlaceholder('Nhập tin nhắn...');
  await input.fill(message);
  await input.press('Enter');
}

test('friend request, acceptance, live direct chat, persistence and archive', async ({ actor }) => {
  const sender = await actor('user', 'Sender');
  const receiver = await actor('user', 'Receiver');
  const senderUser = await data(await sender.request.get(api('/auth/profile')));
  const receiverUser = await data(await receiver.request.get(api('/auth/profile')));
  await connectFriends(sender);
  const search = sender.getByPlaceholder('Tìm theo tên hoặc email (Nhấn Enter)');
  await search.fill(receiverUser.email);
  await search.press('Enter');
  await sender.getByTitle('Thêm bạn', { exact: true }).click();
  await expect(sender.getByText('Đã gửi lời mời kết bạn', { exact: true })).toBeVisible();

  await connectFriends(receiver);
  await receiver.getByRole('heading', { name: senderUser.displayName }).locator('../..').getByRole('button').first().click();
  await expect(receiver.getByText('Đã chấp nhận lời mời', { exact: true })).toBeVisible();
  await sender.getByTitle('Nhắn tin', { exact: true }).click();
  await expect(sender.getByPlaceholder('Nhập tin nhắn...')).toBeVisible();
  await receiver.goto('/chat');
  await receiver.getByRole('button', { name: 'Bạn bè', exact: true }).click();
  const room = receiver.getByRole('button').filter({ has: receiver.getByRole('heading', { name: senderUser.displayName, exact: true }) });
  await room.click();
  await expect(receiver.getByPlaceholder('Nhập tin nhắn...')).toBeVisible();
  await sendMessage(sender, 'Playwright direct hello');
  await expect(receiver.getByText('Playwright direct hello', { exact: true }).last()).toBeVisible();
  await receiver.reload();
  await receiver.getByRole('button', { name: 'Bạn bè', exact: true }).click();
  await room.click();
  await expect(receiver.getByText('Playwright direct hello', { exact: true }).last()).toBeVisible();
  await room.hover();
  await room.getByRole('button', { name: '', exact: true }).click();
  await room.getByRole('button', { name: 'Lưu trữ', exact: true }).click();
  await expect(room).toHaveCount(0);
  await receiver.getByRole('button', { name: 'Lưu trữ', exact: true }).click();
  await expect(room).toBeVisible();
});

test('create a group from a paid booking, cancel and reapply, approve, chat and leave', async ({ actor }) => {
  test.setTimeout(100_000);
  const owner = await actor('court_owner');
  const organizer = await actor('user', 'Organizer');
  const participant = await actor('user', 'Participant');
  const { venue, court } = await courtFixture(owner);
  const player = await data(await participant.request.get(api('/auth/profile')));
  const booking = await data(await organizer.request.post(api('/bookings'), { data: {
    courtId: venue._id, subCourtId: court._id, date: futureDate(3), startTime: '19:00', endTime: '20:00',
  } }));
  await data(await owner.request.post(api('/payment/sepay-webhook'), {
    headers: { Authorization: `Apikey ${process.env.SHUTTLESYNC_E2E_WEBHOOK_TOKEN}` },
    data: { accountNumber, content: booking.bookingCode, transferType: 'in', transferAmount: booking.finalAmount, referenceCode: randomUUID() },
  }));

  const title = account('E2E group').displayName;
  await organizer.goto('/groupplay');
  await organizer.getByRole('button', { name: 'Mở nhóm mới' }).click();
  await organizer.getByRole('button', { name: new RegExp(venue.name) }).click();
  await organizer.getByRole('button', { name: 'TIẾP TỤC', exact: true }).click();
  await organizer.getByPlaceholder(/Tên nhóm chơi/).fill(title);
  const created = organizer.waitForResponse(response => response.url() === api('/group-plays') && response.request().method() === 'POST');
  await organizer.getByRole('button', { name: 'XÁC NHẬN MỞ NHÓM' }).click();
  const group = await data(await created);
  await organizer.goto('/chat');
  await organizer.getByRole('button', { name: new RegExp(title) }).click();

  await participant.goto('/groupplay');
  await participant.getByPlaceholder('Tìm tên nhóm, sân, khu vực...').fill(title);
  await participant.getByRole('heading', { name: title }).click();
  const join = participant.getByRole('button', { name: 'THAM GIA NGAY', exact: true });
  await join.click();
  await participant.getByRole('button', { name: 'HỦY YÊU CẦU' }).click();
  await participant.getByRole('button', { name: 'Đồng ý', exact: true }).click();
  await join.click();
  await expect(organizer.getByText('Có người vừa xin vào nhóm của bạn!')).toBeVisible();
  const chatHeader = organizer.getByRole('heading', { name: title, exact: true }).last().locator('../../..');
  await chatHeader.getByRole('button').filter({ has: organizer.locator('svg.lucide-users') }).click();
  await expect(organizer.getByRole('heading', { name: 'Yêu cầu tham gia' })).toBeVisible();
  await organizer.getByRole('heading', { name: player.displayName }).locator('../../..').getByRole('button').first().click();
  await expect(participant.getByText('Chủ sân đã đồng ý cho bạn vào nhóm. Vào chat ngay!')).toBeVisible();

  await participant.goto('/chat');
  await participant.getByRole('button', { name: new RegExp(title) }).click();
  await sendMessage(participant, 'Playwright group hello');
  await expect(organizer.getByText('Playwright group hello', { exact: true }).last()).toBeVisible();
  await participant.goto('/profile');
  await participant.getByRole('button', { name: /Quản lý nhóm chơi/ }).click();
  await participant.getByRole('button', { name: 'Tham gia', exact: true }).click();
  await expect(participant.getByRole('heading', { name: title })).toBeVisible();
  participant.once('dialog', dialog => dialog.accept());
  await participant.getByTitle('Rời khỏi nhóm').click();
  await expect(participant.getByRole('heading', { name: title })).toHaveCount(0);
  expect((await data(await organizer.request.get(api(`/group-plays/${group._id}`)))).currentPlayers).toBe(1);
  await data(await participant.request.post(api(`/group-plays/${group._id}/join`)));
  const rejected = await data(await organizer.request.post(api(`/group-plays/${group._id}/requests/${player._id}/reject`), {
    data: { reason: 'No places left' },
  }));
  expect(rejected.joinRequests).toEqual(expect.arrayContaining([expect.objectContaining({ userId: player._id, status: 'rejected' })]));
  expect((await data(await organizer.request.post(api(`/group-plays/${group._id}/cancel`)))).status).toBe('cancelled');
});

test('create a tournament, enter a score and advance the winner in the bracket', async ({ actor }) => {
  const player = await actor();
  await player.goto('/profile');
  await player.getByRole('button', { name: 'Giải đấu của tôi' }).click();
  const created = player.waitForResponse(response => response.url() === api('/tournaments/quick'));
  await player.getByRole('button', { name: 'TẠO GIẢI ĐẤU THỬ NGHIỆM' }).click();
  const tournament = await data(await created);
  expect(tournament.matches).toHaveLength(7);
  const match = tournament.matches.find((item: { team1Id?: string; team2Id?: string; winnerId?: string }) => item.team1Id && item.team2Id && !item.winnerId);
  const winner = tournament.teams.find((team: { _id: string }) => team._id === match.team1Id);
  await player.getByText(`Match ${match.matchNumber}`, { exact: true }).click();
  await expect(player.getByRole('heading', { name: 'Cập Nhật Kết Quả' })).toBeVisible();
  await player.getByPlaceholder('0', { exact: true }).nth(0).fill('21');
  await player.getByPlaceholder('0', { exact: true }).nth(1).fill('15');
  await player.getByRole('button', { name: winner.name, exact: true }).click();
  await player.getByRole('button', { name: 'LƯU KẾT QUẢ' }).click();
  await expect(player.getByText(`Match ${match.matchNumber}`, { exact: true }).locator('../..')).toContainText('Finished');
  const result = await data(await player.request.get(api(`/tournaments/${tournament._id}`)));
  expect(result.matches.find((item: { _id: string }) => item._id === match._id)).toMatchObject({ score1: 21, score2: 15, winnerId: winner._id });
  expect(result.matches.some((item: { round: number; team1Id?: string; team2Id?: string }) => item.round === match.round + 1 && [item.team1Id, item.team2Id].includes(winner._id))).toBe(true);
});
