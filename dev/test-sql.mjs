// Проверка миграции на настоящем Postgres (PGlite): подпись initData, права,
// компании и их изоляция, приватность сборов, голосование и фото.
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { DEMO_INVITE, PERSONAS, RpcError, callRpc, createDb, demoImage, seedDemo, signInitData } from './db.mjs';

let db;
let gifts;
let friends;
let work;
const as = (id) => signInitData(PERSONAS[id]);
const rpc = (fn, args) => callRpc(db, fn, args);

async function rejects(promise, { code, message }) {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof RpcError, `expected RpcError, got ${err}`);
    if (code) assert.equal(err.code, code);
    if (message) assert.match(err.message, message);
    return true;
  });
}

before(async () => {
  db = await createDb();
  ({ gifts, rooms: { friends, work } } = await seedDemo(db, { keepToday: true }));
});

describe('Telegram initData', () => {
  test('корректная подпись принимается, профиль создаётся', async () => {
    const res = await rpc('wl_bootstrap', { p_init_data: as(1008), p_room_id: null });
    assert.equal(res.me.id, 1008);
    assert.equal(res.room, null, 'новичок без компаний');
    assert.deepEqual(res.rooms, []);
  });

  test('кириллица, пробелы и спецсимволы в имени не ломают подпись', async () => {
    const user = { id: 2001, first_name: 'Анна-Мария & Co', last_name: 'Д’Артаньян 100%+', username: 'anna' };
    const res = await rpc('wl_bootstrap', {
      p_init_data: signInitData(user, { extra: { start_param: `r${DEMO_INVITE}`, chat_type: 'private' } }),
      p_room_id: null,
    });
    assert.equal(res.me.first_name, 'Анна-Мария & Co');
    assert.equal(res.me.last_name, 'Д’Артаньян 100%+');
  });

  test('initData в кодировке encodeURIComponent (как у клиентов Telegram)', async () => {
    const signed = new URLSearchParams(signInitData({ id: 2002, first_name: "O'Neil (тест) *!~", username: 'oneil' }));
    const raw = [...signed.entries()].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    assert.ok(raw.includes('%20') && !raw.includes('+'));
    const res = await rpc('wl_bootstrap', { p_init_data: raw, p_room_id: null });
    assert.equal(res.me.first_name, "O'Neil (тест) *!~");
  });

  test('чужой токен, подмена пользователя, пустая и устаревшая initData отклоняются', async () => {
    const boot = (initData) => rpc('wl_bootstrap', { p_init_data: initData, p_room_id: null });
    await rejects(boot(signInitData(PERSONAS[1001], { token: '1:wrong' })), { code: '28000', message: /проверить/ });

    const forged = new URLSearchParams(as(1004));
    forged.set('user', JSON.stringify(PERSONAS[1001]));
    await rejects(boot(forged.toString()), { code: '28000' });

    const noHash = new URLSearchParams(as(1004));
    noHash.delete('hash');
    await rejects(boot(noHash.toString()), { code: '28000' });
    await rejects(boot(''), { code: '28000' });

    const old = signInitData(PERSONAS[1004], { authDate: Math.floor(Date.now() / 1000) - 3 * 86400 });
    await rejects(boot(old), { code: '28000', message: /устарела/ });
  });
});

describe('права доступа', () => {
  test('anon не видит таблицы и внутренние функции', async () => {
    for (const sql of ['select * from app.gifts', 'select * from app.pledges', 'select * from app.settings', 'select app.auth($1)']) {
      await assert.rejects(
        db.transaction(async (tx) => {
          await tx.exec('set local role anon');
          await tx.query(sql, sql.includes('$1') ? [as(1001)] : []);
        }),
        /permission denied/,
      );
    }
  });
});

describe('компании', () => {
  test('создание: название и валюта обязательны, создатель — участник и владелец', async () => {
    await rejects(rpc('wl_create_room', { p_init_data: as(1008), p_name: ' ', p_currency: 'VND' }), { message: /название/ });
    await rejects(rpc('wl_create_room', { p_init_data: as(1008), p_name: 'Семья', p_currency: 'донги' }), { message: /валюту/ });

    const room = await rpc('wl_create_room', { p_init_data: as(1008), p_name: '  Семья  ', p_currency: 'vnd' });
    assert.equal(room.name, 'Семья');
    assert.equal(room.currency, 'VND');
    assert.equal(room.is_owner, true);
    assert.equal(room.member_count, 1);
    assert.match(room.invite_code, /^[0-9a-f]{16}$/);

    const boot = await rpc('wl_bootstrap', { p_init_data: as(1008), p_room_id: null });
    assert.equal(boot.room.id, room.id, 'новая компания открывается сразу');
  });

  test('превью приглашения: название, валюта, участники — без кода и вишлистов', async () => {
    const res = await rpc('wl_room_preview', { p_init_data: as(1005), p_invite_code: DEMO_INVITE });
    assert.equal(res.name, 'Друзья · Новый год');
    assert.equal(res.currency, 'VND');
    assert.equal(res.member_count, 4);
    assert.equal(res.is_member, false);
    assert.equal(res.owner.first_name, 'Алиса');
    assert.equal(res.invite_code, undefined);
    assert.equal(res.members_preview.length, 4);
    await rejects(rpc('wl_room_preview', { p_init_data: as(1005), p_invite_code: 'nope000000' }), { message: /не найдено/ });
  });

  test('чужак не видит компанию и не может в ней ничего делать', async () => {
    const stranger = as(1008);
    // открыть чужую компанию нельзя — вернётся своя
    const boot = await rpc('wl_bootstrap', { p_init_data: stranger, p_room_id: friends.id });
    assert.notEqual(boot.room?.id, friends.id);
    assert.ok(!JSON.stringify(boot).includes('Алиса'));

    const forbidden = { code: 'WL403' };
    await rejects(rpc('wl_friend', { p_init_data: stranger, p_room_id: friends.id, p_friend_id: 1001 }), forbidden);
    await rejects(rpc('wl_set_pledge', { p_init_data: stranger, p_room_id: friends.id, p_friend_id: 1001, p_amount: 1 }), forbidden);
    await rejects(rpc('wl_vote', { p_init_data: stranger, p_room_id: friends.id, p_friend_id: 1001, p_gift_id: gifts['Тёплый плед с оленями'], p_on: true }), forbidden);
    await rejects(rpc('wl_set_pool_chat', { p_init_data: stranger, p_room_id: friends.id, p_friend_id: 1001, p_link: 't.me/+hack' }), forbidden);
    await rejects(rpc('wl_save_gift', { p_init_data: stranger, p_room_id: friends.id, p_gift_id: null, p_title: 'X', p_price: 1, p_emoji: null, p_link: null }), forbidden);
    const images = await rpc('wl_gift_images', { p_init_data: stranger, p_gift_ids: [gifts['Капсульная кофемашина']] });
    assert.deepEqual(images, {}, 'фото чужой компании не отдаются');
  });

  test('компании изолированы: в «Работе» не видно «Друзей» и наоборот', async () => {
    const atWork = await rpc('wl_bootstrap', { p_init_data: as(1006), p_room_id: null });
    assert.equal(atWork.room.currency, 'RUB');
    assert.deepEqual(atWork.members.map((m) => m.first_name).sort(), ['Катя', 'Пётр']);

    const katya = await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: work.id });
    assert.deepEqual(katya.rooms.map((r) => r.name), ['Друзья · Новый год', 'Работа']);
    assert.ok(!katya.members.some((m) => m.first_name === 'Алиса'));
    // нельзя скинуться участнику другой компании
    await rejects(
      rpc('wl_set_pledge', { p_init_data: as(1004), p_room_id: work.id, p_friend_id: 1001, p_amount: 100 }),
      { message: /не найден/ },
    );
    // последняя открытая компания запоминается
    const again = await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: null });
    assert.equal(again.room.id, work.id);
    await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: friends.id });
  });

  test('вступление по приглашению, повторное — без дублей', async () => {
    const joined = await rpc('wl_join_room', { p_init_data: as(1005), p_invite_code: DEMO_INVITE });
    assert.equal(joined.id, friends.id);
    await rpc('wl_join_room', { p_init_data: as(1005), p_invite_code: DEMO_INVITE });
    const boot = await rpc('wl_bootstrap', { p_init_data: as(1005), p_room_id: null });
    assert.equal(boot.room.id, friends.id);
    assert.equal(boot.room.member_count, 5);
    assert.deepEqual(boot.gifts, []);
    assert.equal(boot.members.length, 4);
  });

  test('выход: подарки и взносы уходящего пропадают, владелец передаётся, пустая компания удаляется', async () => {
    const room = await rpc('wl_create_room', { p_init_data: as(1007), p_name: 'Временная', p_currency: 'USD' });
    await rpc('wl_join_room', { p_init_data: as(1006), p_invite_code: room.invite_code });
    const g = await rpc('wl_save_gift', { p_init_data: as(1007), p_room_id: room.id, p_gift_id: null, p_title: 'Кружка', p_price: 15, p_emoji: null, p_link: null });
    await rpc('wl_set_pledge', { p_init_data: as(1006), p_room_id: room.id, p_friend_id: 1007, p_amount: 10 });

    await rpc('wl_leave_room', { p_init_data: as(1007), p_room_id: room.id });
    const { rows } = await db.query(
      'select (select count(*)::int from app.gifts where id = $1) as gifts, (select count(*)::int from app.pledges where room_id = $2) as pledges, (select owner_id from app.rooms where id = $2) as owner',
      [g.id, room.id],
    );
    assert.deepEqual(rows[0], { gifts: 0, pledges: 0, owner: 1006 });

    await rpc('wl_leave_room', { p_init_data: as(1006), p_room_id: room.id });
    const left = await db.query('select count(*)::int as n from app.rooms where id = $1', [room.id]);
    assert.equal(left.rows[0].n, 0);
  });
});

describe('приватность', () => {
  test('не участник сбора не видит ни сумм, ни участников, ни чата', async () => {
    const res = await rpc('wl_friend', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1001 });
    assert.deepEqual(Object.keys(res).sort(), ['decided', 'friend', 'gifts', 'my_pledge', 'pool_chat', 'purchase', 'stage', 'supporters']);
    assert.equal(res.stage.i_support, false);
    assert.deepEqual(
      [res.stage.team, res.stage.final_gifts, res.stage.voted_count, res.stage.supporter_count],
      [null, null, null, null],
      'кто скидывается и подробности сбора — только участникам',
    );
    const card = (await rpc('wl_bootstrap', { p_init_data: as(1003), p_room_id: friends.id })).members.find((m) => m.id === 1001);
    assert.equal(card.pool.team, null, 'и на главном экране тоже');
    assert.equal(res.supporters, null);
    assert.equal(res.purchase, null);
    assert.equal(res.pool_chat, null);
    const json = JSON.stringify(res);
    for (const leak of ['1000000', '700000', '1700000', 'Миша', 'Катя', 'AliceGift', 'voters']) {
      assert.ok(!json.includes(leak), `утечка: ${leak}`);
    }
    const plaid = res.gifts.find((g) => g.title === 'Тёплый плед с оленями');
    assert.equal(plaid.pct, 100);
    assert.equal(plaid.vote_pct, 50, 'за плед — 1 из 2 участников сбора');
    assert.equal(plaid.picked, true);
  });

  test('участники сбора видят друг друга и чат, но не суммы', async () => {
    const res = await rpc('wl_friend', { p_init_data: as(1004), p_room_id: friends.id, p_friend_id: 1001 });
    assert.deepEqual(res.supporters.map((s) => [s.first_name, s.username, s.is_me]), [
      ['Миша', 'misha_k', false],
      ['Катя', 'katya_iv', true],
    ]);
    assert.deepEqual(res.stage.team.map((s) => [s.first_name, s.is_me]), [['Миша', false], ['Катя', true]], 'имена — в карточке этапа');
    const card = (await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: friends.id })).members.find((m) => m.id === 1001);
    assert.deepEqual(card.pool.team.map((s) => s.first_name), ['Миша', 'Катя'], 'и на карточке друга на главном');
    assert.equal(res.pool_chat.link, 'https://t.me/+AliceGift2027demo');
    assert.equal(res.pool_chat.set_by.first_name, 'Миша');
    const json = JSON.stringify(res);
    assert.ok(!json.includes('1000000') && !json.includes('1700000'), 'чужих сумм нет');
    assert.ok(!json.includes('voters'), 'кто за что голосовал — не видно');
  });

  test('в списке участников — только проценты сбора', async () => {
    const res = await rpc('wl_bootstrap', { p_init_data: as(1003), p_room_id: friends.id });
    const alice = res.members.find((m) => m.id === 1001);
    assert.deepEqual(alice.progress, [100, 100, 48, 12]);
    assert.equal(alice.funded_count, 2);
    assert.deepEqual(alice.picked.map((p) => p.title), ['Тёплый плед с оленями']);
    const json = JSON.stringify(res.members);
    assert.ok(!json.includes('1700000') && !json.includes('supporters'));
  });

  test('имениннику не видно даже, скидывается ли кто-то', async () => {
    const res = await rpc('wl_bootstrap', { p_init_data: as(1001), p_room_id: friends.id });
    assert.ok(!('has_supporters' in res));
    assert.ok(!JSON.stringify(res).includes('1000000'), 'ни сумм');
    assert.ok(!res.members.some((m) => m.id === 1001), 'своего сбора в списке нет — только сборы на других');
    await rejects(rpc('wl_friend', { p_init_data: as(1001), p_room_id: friends.id, p_friend_id: 1001 }), { message: /нельзя/ });
  });
});

describe('вишлист', () => {
  test('добавление, правка и удаление своего подарка', async () => {
    const g = await rpc('wl_save_gift', {
      p_init_data: as(1005), p_room_id: friends.id, p_gift_id: null, p_title: '  Наушники  ', p_price: 7990000, p_emoji: '🎧', p_link: 'shopee.vn/x',
    });
    assert.equal(g.title, 'Наушники');
    assert.equal(g.price, 7990000);
    assert.equal(g.link, 'https://shopee.vn/x');

    const upd = await rpc('wl_save_gift', {
      p_init_data: as(1005), p_room_id: friends.id, p_gift_id: g.id, p_title: 'Наушники Sony', p_price: 899000000000, p_emoji: '🎧', p_link: '',
    });
    assert.equal(upd.price, 899000000000, 'bigint: большие суммы в донгах');
    assert.equal(upd.link, null);

    await rejects(rpc('wl_save_gift', {
      p_init_data: as(1004), p_room_id: friends.id, p_gift_id: g.id, p_title: 'взлом', p_price: 1, p_emoji: null, p_link: null,
    }), { message: /не найден/ });
    assert.equal((await rpc('wl_delete_gift', { p_init_data: as(1004), p_gift_id: g.id })).deleted, false);
    assert.equal((await rpc('wl_delete_gift', { p_init_data: as(1005), p_gift_id: g.id })).deleted, true);
  });

  test('валидация названия и цены', async () => {
    const base = { p_init_data: as(1005), p_room_id: friends.id, p_gift_id: null, p_emoji: null, p_link: null };
    await rejects(rpc('wl_save_gift', { ...base, p_title: ' ', p_price: 100 }), { message: /Укажите/ });
    await rejects(rpc('wl_save_gift', { ...base, p_title: 'X', p_price: 0 }), { message: /цену/ });
  });

  test('в списке видны все участники компании, кроме меня; без вишлиста — в конце', async () => {
    await rpc('wl_join_room', { p_init_data: as(1006), p_invite_code: DEMO_INVITE });
    const res = await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: friends.id });
    const names = res.members.map((m) => m.first_name);
    assert.equal(names[0], 'Алиса', 'сначала те, кому я скидываюсь');
    assert.deepEqual(names.slice(-2), ['Ирина', 'Макс'], 'без подарков — в конце');
    assert.ok(!names.includes('Катя'));
    assert.deepEqual(res.members.slice(-2).map((m) => m.gift_count), [0, 0]);
    await rpc('wl_leave_room', { p_init_data: as(1006), p_room_id: friends.id });
  });
});

describe('сбор и голосование', () => {
  test('взнос двигает проценты; others_pct — без моего вклада', async () => {
    const res = await rpc('wl_set_pledge', { p_init_data: as(1005), p_room_id: friends.id, p_friend_id: 1001, p_amount: 1800000 });
    assert.equal(res.my_pledge, 1800000);
    const coffee = res.gifts.find((g) => g.title === 'Капсульная кофемашина');
    assert.equal(coffee.funded, true, '1 700 000 + 1 800 000 ≥ 3 490 000');
    assert.equal(coffee.pct, 100);
    assert.equal(coffee.others_pct, 48);
    const airpods = res.gifts.find((g) => g.title === 'Наушники AirPods Max');
    assert.equal(airpods.pct, 25);
    assert.deepEqual(res.gifts.map((g) => g.price), [350000, 890000, 3490000, 13990000], 'подарки по цене');
  });

  test('нельзя скинуться самому себе', async () => {
    await rejects(rpc('wl_set_pledge', { p_init_data: as(1001), p_room_id: friends.id, p_friend_id: 1001, p_amount: 100 }), { message: /самому себе/ });
  });

  test('голосовать можно только участнику сбора и только за подарок друга', async () => {
    await rejects(
      rpc('wl_vote', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1001, p_gift_id: gifts['Капсульная кофемашина'], p_on: true }),
      { message: /сначала укажите/ },
    );
    await rejects(
      rpc('wl_vote', { p_init_data: as(1005), p_room_id: friends.id, p_friend_id: 1001, p_gift_id: gifts['Лонгборд'], p_on: true }),
      { message: /не найден/ },
    );
  });

  test('голоса за несколько подарков и итоговый набор в пределах бюджета', async () => {
    const vote = (id, title, on = true) =>
      rpc('wl_vote', { p_init_data: as(id), p_room_id: friends.id, p_friend_id: 1001, p_gift_id: gifts[title], p_on: on });
    const by = (res, title) => res.gifts.find((g) => g.title === title);
    const picked = (res) => res.gifts.filter((g) => g.picked).map((g) => g.title);

    // бюджет 3 500 000: Миша (плед), Катя и Макс — за кофемашину
    let res = await vote(1004, 'Капсульная кофемашина');
    assert.equal(by(res, 'Капсульная кофемашина').vote_pct, 33);
    assert.equal(res.decided, false, 'Макс ещё не голосовал');

    res = await vote(1005, 'Капсульная кофемашина');
    assert.equal(by(res, 'Капсульная кофемашина').vote_pct, 67);
    assert.equal(by(res, 'Капсульная кофемашина').my_vote, true);
    assert.equal(res.decided, true, 'все трое проголосовали');
    assert.deepEqual(picked(res), ['Капсульная кофемашина'], 'после кофемашины на плед уже не хватает');

    // Макс передумал: за плед и книгу — денег хватает сразу на два подарка
    await vote(1005, 'Капсульная кофемашина', false);
    await vote(1005, 'Тёплый плед с оленями');
    res = await vote(1005, 'Книга «Мастер и Маргарита», подарочное издание');
    assert.deepEqual(
      res.gifts.filter((g) => g.my_vote).map((g) => g.title).sort(),
      ['Книга «Мастер и Маргарита», подарочное издание', 'Тёплый плед с оленями'],
    );
    assert.deepEqual(picked(res), ['Книга «Мастер и Маргарита», подарочное издание', 'Тёплый плед с оленями']);
    assert.equal(res.decided, true);

    const list = await rpc('wl_bootstrap', { p_init_data: as(1003), p_room_id: friends.id });
    assert.equal(list.members.find((m) => m.id === 1001).picked.length, 2);

    // вернули как было: Макс за кофемашину
    await vote(1005, 'Тёплый плед с оленями', false);
    await vote(1005, 'Книга «Мастер и Маргарита», подарочное издание', false);
    res = await vote(1005, 'Капсульная кофемашина');
    assert.deepEqual(picked(res), ['Капсульная кофемашина']);
  });

  test('ссылка на чат сбора: только Telegram, задать и убрать может участник', async () => {
    const set = (id, link) => rpc('wl_set_pool_chat', { p_init_data: as(id), p_room_id: friends.id, p_friend_id: 1001, p_link: link });
    await rejects(set(1005, 'https://evil.example.com/+abc'), { message: /ссылка-приглашение/ });
    await rejects(set(1003, 't.me/+notsupporter'), { message: /только тем, кто скидывается/ });
    await rejects(set(1001, 't.me/+owner'), { message: /только тем, кто скидывается/ });
    let res = await set(1005, 'telegram.me/joinchat/AbCdEf123');
    assert.equal(res.pool_chat.link, 'https://t.me/joinchat/AbCdEf123');
    assert.equal(res.pool_chat.set_by.first_name, 'Макс');
    res = await set(1005, '');
    assert.equal(res.pool_chat, null);
    res = await set(1002, 'https://t.me/+AliceGift2027demo');
    assert.equal(res.pool_chat.link, 'https://t.me/+AliceGift2027demo');
  });

  test('выход из сбора убирает и голос', async () => {
    await rpc('wl_vote', { p_init_data: as(1005), p_room_id: friends.id, p_friend_id: 1001, p_gift_id: gifts['Наушники AirPods Max'], p_on: true });
    const res = await rpc('wl_set_pledge', { p_init_data: as(1005), p_room_id: friends.id, p_friend_id: 1001, p_amount: 0 });
    assert.equal(res.my_pledge, null);
    assert.ok(res.gifts.every((g) => !g.my_vote), 'все голоса Макса пропали');
    assert.equal(res.supporters, null, 'вышел из сбора — участников больше не видно');
    assert.equal(res.gifts.find((g) => g.title === 'Наушники AirPods Max').vote_pct, 0);
    assert.equal(res.gifts.find((g) => g.title === 'Капсульная кофемашина').funded, false);
  });

  test('удаление подарка убирает голоса за него', async () => {
    const g = await rpc('wl_save_gift', {
      p_init_data: as(1002), p_room_id: friends.id, p_gift_id: null, p_title: 'Временный', p_price: 100, p_emoji: '🎁', p_link: null,
    });
    await rpc('wl_vote', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1002, p_gift_id: g.id, p_on: true });
    await rpc('wl_delete_gift', { p_init_data: as(1002), p_gift_id: g.id });
    const { rows } = await db.query('select count(*)::int as n from app.votes where gift_id = $1', [g.id]);
    assert.equal(rows[0].n, 0);
  });
});

describe('фото подарков', () => {
  test('списки отдают только версию фото, а не саму картинку', async () => {
    const res = await rpc('wl_friend', { p_init_data: as(1005), p_room_id: friends.id, p_friend_id: 1001 });
    assert.equal(typeof res.gifts.find((g) => g.title === 'Капсульная кофемашина').image_rev, 'number');
    assert.ok(!JSON.stringify(res).includes('data:image'));
  });

  test('участники компании получают фото по списку id', async () => {
    const ids = [gifts['Капсульная кофемашина'], gifts['Тёплый плед с оленями'], gifts['Носки с оленями']];
    const res = await rpc('wl_gift_images', { p_init_data: as(1004), p_gift_ids: ids });
    assert.ok(res[ids[0]].data.startsWith('data:image/jpeg;base64,'));
    assert.ok(res[ids[1]]);
    assert.equal(res[ids[2]], undefined, 'у носков нет фото');
  });

  test('замена и удаление своего фото, версия растёт', async () => {
    const g = await rpc('wl_save_gift', {
      p_init_data: as(1005), p_room_id: friends.id, p_gift_id: null, p_title: 'Фото-тест', p_price: 100, p_emoji: null, p_link: null,
    });
    assert.equal(g.image_rev, null);
    const a = await rpc('wl_set_gift_image', { p_init_data: as(1005), p_gift_id: g.id, p_image: demoImage('coffee') });
    const b = await rpc('wl_set_gift_image', { p_init_data: as(1005), p_gift_id: g.id, p_image: demoImage('plaid') });
    assert.ok(b.image_rev > a.image_rev);
    const img = await rpc('wl_gift_images', { p_init_data: as(1004), p_gift_ids: [g.id] });
    assert.equal(img[g.id].data, demoImage('plaid'));
    const c = await rpc('wl_set_gift_image', { p_init_data: as(1005), p_gift_id: g.id, p_image: '' });
    assert.equal(c.image_rev, null);
    assert.deepEqual(await rpc('wl_gift_images', { p_init_data: as(1004), p_gift_ids: [g.id] }), {});
    await rpc('wl_delete_gift', { p_init_data: as(1005), p_gift_id: g.id });
  });

  test('чужому подарку фото не поставить', async () => {
    await rejects(
      rpc('wl_set_gift_image', { p_init_data: as(1004), p_gift_id: gifts['Лонгборд'], p_image: demoImage('coffee') }),
      { message: /не найден/ },
    );
  });

  test('не картинка, SVG и слишком большой файл отклоняются', async () => {
    const id = gifts['Камера Instax mini'];
    const set = (img) => rpc('wl_set_gift_image', { p_init_data: as(1004), p_gift_id: id, p_image: img });
    await rejects(set('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), { message: /Поддерживаются/ });
    await rejects(set(`data:image/jpeg;base64,${Buffer.from('<html><script>alert(1)</script>').toString('base64')}`), { message: /не похож/ });
    await rejects(set(`data:image/jpeg;base64,/9j/${'A'.repeat(460000)}`), { message: /слишком большая/ });
  });

  test('фото удаляется вместе с подарком', async () => {
    const g = await rpc('wl_save_gift', {
      p_init_data: as(1003), p_room_id: friends.id, p_gift_id: null, p_title: 'Удаляемый', p_price: 100, p_emoji: null, p_link: null,
    });
    await rpc('wl_set_gift_image', { p_init_data: as(1003), p_gift_id: g.id, p_image: demoImage('book') });
    await rpc('wl_delete_gift', { p_init_data: as(1003), p_gift_id: g.id });
    const { rows } = await db.query('select count(*)::int as n from app.gift_images where gift_id = $1', [g.id]);
    assert.equal(rows[0].n, 0);
  });
});

describe('бронь «подарю сам»', () => {
  const reserve = (id, title, on = true) =>
    rpc('wl_reserve_gift', { p_init_data: as(id), p_room_id: friends.id, p_gift_id: gifts[title], p_reserve: on });
  const socksOf = (res) => res.gifts.find((g) => g.title === 'Носки с оленями');

  test('бронь сбрасывает голоса за подарок и видна забронировавшему', async () => {
    // Оля скидывается Мише и голосует за носки
    await rpc('wl_vote', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1002, p_gift_id: gifts['Носки с оленями'], p_on: true });
    const res = await reserve(1004, 'Носки с оленями');
    const socks = socksOf(res);
    assert.equal(socks.reserved, true);
    assert.equal(socks.reserved_by_me, true);
    assert.equal(socks.vote_pct, null);
    const olya = await rpc('wl_friend', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1002 });
    assert.equal(socksOf(olya).my_vote, false, 'голос Оли за носки сброшен');
  });

  test('остальные видят бронь, но не знают, чья она', async () => {
    const res = await rpc('wl_friend', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1002 });
    const socks = socksOf(res);
    assert.equal(socks.reserved, true);
    assert.equal(socks.reserved_by_me, false);
    const json = JSON.stringify(res);
    assert.ok(!json.includes('1004') && !json.includes('Катя') && !json.includes('reserver'));
  });

  test('владелец не видит даже факта брони', async () => {
    const res = await rpc('wl_bootstrap', { p_init_data: as(1002), p_room_id: friends.id });
    assert.ok(!JSON.stringify(res.gifts).includes('reserv'));
    await rejects(
      rpc('wl_reserve_gift', { p_init_data: as(1002), p_room_id: friends.id, p_gift_id: gifts['Лонгборд'], p_reserve: true }),
      { message: /Свой подарок/ },
    );
  });

  test('второй желающий получает отказ, чужак — WL403', async () => {
    await rejects(reserve(1005, 'Носки с оленями'), { message: /уже кто-то дарит/ });
    await rejects(
      rpc('wl_reserve_gift', { p_init_data: as(1008), p_room_id: friends.id, p_gift_id: gifts['Носки с оленями'], p_reserve: true }),
      { code: 'WL403' },
    );
    // повторная бронь своим же — не ошибка
    assert.equal(socksOf(await reserve(1004, 'Носки с оленями')).reserved_by_me, true);
  });

  test('за забронированный подарок нельзя голосовать', async () => {
    await rejects(
      rpc('wl_vote', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1002, p_gift_id: gifts['Носки с оленями'], p_on: true }),
      { message: /уже кто-то дарит сам/ },
    );
  });

  test('забронированные подарки не входят в прогресс сбора', async () => {
    const olya = await rpc('wl_bootstrap', { p_init_data: as(1003), p_room_id: friends.id });
    const misha = olya.members.find((m) => m.id === 1002);
    assert.equal(misha.gift_count, 3);
    assert.equal(misha.pool_count, 2);
    assert.equal(misha.reserved_count, 1);
    assert.equal(misha.my_reserved_count, 0);
    assert.equal(misha.progress.length, 2);
    const katya = await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: friends.id });
    assert.equal(katya.members.find((m) => m.id === 1002).my_reserved_count, 1);
  });

  test('снять бронь может только тот, кто её поставил', async () => {
    await reserve(1003, 'Носки с оленями', false);
    let res = await rpc('wl_friend', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1002 });
    assert.equal(socksOf(res).reserved, true, 'чужая бронь осталась');
    res = await reserve(1004, 'Носки с оленями', false);
    assert.equal(socksOf(res).reserved, false);
  });

  test('бронь пропадает с подарком и с выходом из компании', async () => {
    const room = await rpc('wl_create_room', { p_init_data: as(1007), p_name: 'Бронь', p_currency: 'EUR' });
    await rpc('wl_join_room', { p_init_data: as(1006), p_invite_code: room.invite_code });
    const add = (title) => rpc('wl_save_gift', { p_init_data: as(1007), p_room_id: room.id, p_gift_id: null, p_title: title, p_price: 10, p_emoji: null, p_link: null });
    const a = await add('Шарф');
    const b = await add('Кружка');
    const res = (gift) => rpc('wl_reserve_gift', { p_init_data: as(1006), p_room_id: room.id, p_gift_id: gift.id, p_reserve: true });
    await res(a);
    await res(b);
    const count = async () => (await db.query('select count(*)::int as n from app.reservations where room_id = $1', [room.id])).rows[0].n;
    assert.equal(await count(), 2);
    await rpc('wl_delete_gift', { p_init_data: as(1007), p_gift_id: a.id });
    assert.equal(await count(), 1);
    await rpc('wl_leave_room', { p_init_data: as(1006), p_room_id: room.id });
    assert.equal(await count(), 0);
  });
});


describe('комментарий, «очень хочу», «не хватает»', () => {
  test('комментарий и «очень хочу» видны друзьям', async () => {
    const res = await rpc('wl_friend', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1001 });
    const coffee = res.gifts.find((g) => g.title === 'Капсульная кофемашина');
    assert.equal(coffee.note, 'Под капсулы Nespresso, чёрная');
    assert.equal(coffee.must_have, true);
    assert.equal(res.gifts.find((g) => g.title === 'Тёплый плед с оленями').must_have, false);
  });

  test('сколько не хватает — с моим взносом и без', async () => {
    const res = await rpc('wl_friend', { p_init_data: as(1004), p_room_id: friends.id, p_friend_id: 1001 });
    const coffee = res.gifts.find((g) => g.title === 'Капсульная кофемашина');
    // собрано 1 700 000 (Миша 1 000 000 + Катя 700 000) — участники сбора уже без Макса
    const pool = 3490000 - coffee.missing;
    assert.equal(coffee.others_missing - coffee.missing, res.my_pledge, 'разница — мой взнос');
    assert.ok(pool > 0);
    assert.equal(res.gifts.find((g) => g.title === 'Тёплый плед с оленями').missing, 0);
    const list = await rpc('wl_bootstrap', { p_init_data: as(1003), p_room_id: friends.id });
    assert.equal(list.members.find((m) => m.id === 1001).next_missing, coffee.missing);
  });

  test('без новых полей старый клиент сохраняет подарок как раньше', async () => {
    const g = await rpc('wl_save_gift', {
      p_init_data: as(1007), p_room_id: work.id, p_gift_id: null, p_title: 'Без комментария', p_price: 100, p_emoji: null, p_link: null,
    });
    assert.equal(g.note, null);
    assert.equal(g.must_have, false);
    await rpc('wl_delete_gift', { p_init_data: as(1007), p_gift_id: g.id });
  });
});

describe('на сколько подарков хватает сразу', () => {
  const poolOf = (res) => res.gifts.filter((g) => !g.reserved && !g.received);

  test('набор от дешёвых к дорогим: сколько не хватает, чтобы купить подарок вместе с более дешёвыми', async () => {
    const res = await rpc('wl_friend', { p_init_data: as(1004), p_room_id: friends.id, p_friend_id: 1001 });
    const pool = poolOf(res);
    const unfunded = pool.find((g) => !g.funded);
    const total = unfunded.price - unfunded.missing;
    let cum = 0;
    for (const g of pool) {
      cum += g.price;
      assert.equal(g.together_missing, Math.max(0, cum - total), g.title);
      assert.equal(g.together_others_missing, Math.max(0, cum - (total - res.my_pledge)), g.title);
    }
    const together = pool.filter((g) => g.together_missing === 0).length;
    const list = await rpc('wl_bootstrap', { p_init_data: as(1003), p_room_id: friends.id });
    const alice = list.members.find((m) => m.id === 1001);
    assert.equal(alice.together_count, together);
    assert.equal(alice.together_next_missing, pool[together].together_missing);
    assert.ok(alice.funded_count >= alice.together_count, 'по отдельности хватает не меньше, чем сразу');
  });

  test('что ещё влезет к выбранным по голосам', async () => {
    const res = await rpc('wl_friend', { p_init_data: as(1004), p_room_id: friends.id, p_friend_id: 1001 });
    const pool = poolOf(res);
    const picked = pool.filter((g) => g.picked);
    const unfunded = pool.find((g) => !g.funded);
    const total = unfunded.price - unfunded.missing;
    const pickedSum = picked.reduce((sum, g) => sum + g.price, 0);
    assert.ok(picked.length > 0 && picked.length < pool.length, 'есть выбранные и невыбранные подарки');
    for (const g of pool) {
      if (g.picked || !picked.length) assert.equal(g.extra_missing, null, g.title);
      else assert.equal(g.extra_missing, Math.max(0, pickedSum + g.price - total), g.title);
    }
    // подарки вне сбора в наборы не входят
    for (const g of res.gifts.filter((x) => x.reserved || x.received)) {
      assert.equal(g.together_missing, null);
      assert.equal(g.extra_missing, null);
    }
  });
});

describe('«мне это подарили»', () => {
  test('подаренный подарок выпадает из сбора, голосов и броней', async () => {
    const gifts1 = (await rpc('wl_bootstrap', { p_init_data: as(1002), p_room_id: friends.id })).gifts;
    const socks = gifts1.find((g) => g.title === 'Носки с оленями');
    await rejects(rpc('wl_set_gift_received', { p_init_data: as(1003), p_gift_id: socks.id, p_received: true }), { message: /не найден/ });
    const marked = await rpc('wl_set_gift_received', { p_init_data: as(1002), p_gift_id: socks.id, p_received: true });
    assert.equal(marked.received, true);

    const view = await rpc('wl_friend', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1002 });
    const s = view.gifts.find((g) => g.id === socks.id);
    assert.equal(s.received, true);
    assert.equal(s.vote_pct, null);
    await rejects(rpc('wl_vote', { p_init_data: as(1003), p_room_id: friends.id, p_friend_id: 1002, p_gift_id: socks.id, p_on: true }), { message: /уже подарили/ });
    await rejects(rpc('wl_reserve_gift', { p_init_data: as(1004), p_room_id: friends.id, p_gift_id: socks.id, p_reserve: true }), { message: /уже подарили/ });
    const list = await rpc('wl_bootstrap', { p_init_data: as(1003), p_room_id: friends.id });
    assert.equal(list.members.find((m) => m.id === 1002).pool_count, 2, 'в сборе остались два подарка');

    await rpc('wl_set_gift_received', { p_init_data: as(1002), p_gift_id: socks.id, p_received: false });
  });
});

describe('«я покупаю» и «куплено»', () => {
  const buy = (id, action) => rpc('wl_pool_purchase', { p_init_data: as(id), p_room_id: friends.id, p_friend_id: 1003, p_action: action });
  // сбор для Оли: Алиса (за акварель) и Миша
  test('покупку берёт участник сбора, второй — получает отказ', async () => {
    await rejects(buy(1004, 'take'), { message: /участники сбора/ });
    // на акварель (за неё голос Алисы) денег пока не хватает
    await rejects(buy(1001, 'take'), { message: /пока не хватает/ });
    await rpc('wl_vote', { p_init_data: as(1002), p_room_id: friends.id, p_friend_id: 1003, p_gift_id: gifts['Свечи ручной работы'], p_on: true });
    const res = await buy(1001, 'take');
    assert.equal(res.purchase.status, 'buying');
    assert.equal(res.purchase.is_me, true);
    assert.equal(res.purchase.buyer.first_name, 'Алиса');
    assert.deepEqual(res.purchase.gifts.map((g) => g.title), ['Свечи ручной работы']);
    await rejects(buy(1002, 'take'), { message: /уже взял\(а\) Алиса/ });
    await rejects(buy(1002, 'bought'), { message: /только тот, кто покупает/ });
  });

  test('не участник сбора видит статус, но не имя покупателя', async () => {
    const res = await rpc('wl_friend', { p_init_data: as(1004), p_room_id: friends.id, p_friend_id: 1003 });
    assert.equal(res.purchase.status, 'buying');
    assert.equal(res.purchase.buyer, null);
  });

  test('«Куплено» закрывает сбор: взносы и голоса больше не меняются', async () => {
    const res = await buy(1001, 'bought');
    assert.equal(res.purchase.status, 'bought');
    await rejects(rpc('wl_set_pledge', { p_init_data: as(1002), p_room_id: friends.id, p_friend_id: 1003, p_amount: 1 }), { message: /сбор закрыт/ });
    await rejects(rpc('wl_vote', { p_init_data: as(1002), p_room_id: friends.id, p_friend_id: 1003, p_gift_id: gifts['Набор акварели'], p_on: true }), { message: /закрыто/ });
    const list = await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: friends.id });
    assert.equal(list.members.find((m) => m.id === 1003).purchase_status, 'bought');
    // вернули, чтобы не мешать остальным тестам
    await buy(1001, 'reopen');
    await buy(1001, 'release');
  });
});

describe('уведомления бота', () => {
  const last = async (userId, n = 1) =>
    (await db.query('select text from app.notifications where user_id = $1 order by id desc limit $2', [userId, n])).rows.map((r) => r.text);
  const clear = () => db.query('delete from app.notifications');

  test('вступление в компанию и первый подарок', async () => {
    await clear();
    await rpc('wl_join_room', { p_init_data: as(1008), p_invite_code: work.invite_code });
    assert.match((await last(1006))[0], /Гость теперь в «Работа»/);
    assert.equal((await last(1008)).length, 0, 'себе не пишем');
    await rpc('wl_save_gift', { p_init_data: as(1008), p_room_id: work.id, p_gift_id: null, p_title: 'Термос', p_price: 1500, p_emoji: null, p_link: null });
    assert.match((await last(1007))[0], /У Гость появился вишлист в «Работа»/);
    await rpc('wl_save_gift', { p_init_data: as(1008), p_room_id: work.id, p_gift_id: null, p_title: 'Кружка', p_price: 500, p_emoji: null, p_link: null });
    assert.equal((await last(1007, 5)).filter((t) => /появился вишлист/.test(t)).length, 1, 'только о первом подарке');
  });

  test('«уже хватает» и «все проголосовали» — участникам сбора, не владельцу', async () => {
    await clear();
    await rpc('wl_set_pledge', { p_init_data: as(1004), p_room_id: work.id, p_friend_id: 1008, p_amount: 600 });
    await rpc('wl_set_pledge', { p_init_data: as(1006), p_room_id: work.id, p_friend_id: 1008, p_amount: 1000 });
    assert.match((await last(1004))[0], /уже хватает на .*Термос/);
    assert.equal((await last(1008)).length, 0, 'владелец ничего не знает');

    const termos = (await rpc('wl_friend', { p_init_data: as(1004), p_room_id: work.id, p_friend_id: 1008 })).gifts.find((g) => g.title === 'Термос');
    await rpc('wl_vote', { p_init_data: as(1004), p_room_id: work.id, p_friend_id: 1008, p_gift_id: termos.id, p_on: true });
    await rpc('wl_vote', { p_init_data: as(1006), p_room_id: work.id, p_friend_id: 1008, p_gift_id: termos.id, p_on: true });
    assert.match((await last(1004))[0], /Все проголосовали .*покупаем .*Термос/);

    await rpc('wl_pool_purchase', { p_init_data: as(1006), p_room_id: work.id, p_friend_id: 1008, p_action: 'take' });
    assert.match((await last(1004))[0], /Ирина берёт на себя покупку/);
    await rpc('wl_pool_purchase', { p_init_data: as(1006), p_room_id: work.id, p_friend_id: 1008, p_action: 'bought' });
    assert.match((await last(1004))[0], /Подарок куплен/);
    assert.equal((await last(1008)).length, 0);
  });

  test('бронь — без уведомлений', async () => {
    await clear();
    const g = (await rpc('wl_friend', { p_init_data: as(1007), p_room_id: work.id, p_friend_id: 1008 })).gifts.find((x) => x.title === 'Кружка');
    await rpc('wl_reserve_gift', { p_init_data: as(1007), p_room_id: work.id, p_gift_id: g.id, p_reserve: true });
    const { rows } = await db.query('select count(*)::int as n from app.notifications');
    assert.equal(rows[0].n, 0);
  });

  test('напоминания: за 7 дней — пустым вишлистам, с кнопкой «Открыть» в компанию', async () => {
    await clear();
    assert.equal(await (await db.query("select app.daily_reminders('2026-12-20') as n")).rows[0].n, 0, '12 дней — не день напоминаний');
    const n = (await db.query("select app.daily_reminders('2026-12-25') as n")).rows[0].n;
    assert.ok(n > 0);
    // у Макса пустой вишлист в «Друзьях»
    const { rows } = await db.query("select text, open from app.notifications where user_id = 1005 and text like '%пока пустой%'");
    assert.match(rows[0].text, /7 дней.*пока пустой/);
    assert.equal(rows[0].open, 'h' + friends.id.replaceAll('-', ''));
    assert.ok(!(await last(1004, 10)).some((t) => /не закрыт/.test(t)), 'участникам сбора — напоминания по этапам, а не общие');
  });
});

describe('Тайный Санта', () => {
  const santa = (id, action, budget = null) => rpc('wl_santa', { p_init_data: as(id), p_room_id: friends.id, p_action: action, p_budget: budget });

  test('запускает только создатель компании', async () => {
    await rejects(santa(1004, 'open'), { message: /создатель компании/ });
    const res = await santa(1001, 'open', 500000);
    assert.equal(res.status, 'open');
    assert.equal(res.budget, 500000);
    assert.equal(res.joined, true, 'создатель участвует сразу');
    const boot = await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: friends.id });
    assert.equal(boot.santa.status, 'open');
    assert.equal(boot.santa.joined, false);
  });

  test('жеребьёвка — от трёх участников, никто не дарит сам себе и видит только свою пару', async () => {
    await santa(1002, 'join');
    await rejects(santa(1001, 'draw'), { message: /три участника/ });
    await santa(1004, 'join');
    await santa(1005, 'join');
    await santa(1005, 'leave');
    await santa(1003, 'join');
    await rejects(santa(1002, 'draw'), { message: /создатель/ });
    const res = await santa(1001, 'draw');
    assert.equal(res.status, 'drawn');
    await rejects(santa(1005, 'join'), { message: /уже прошла/ });

    const ids = [1001, 1002, 1004, 1003];
    const receivers = [];
    for (const id of ids) {
      const s = (await rpc('wl_bootstrap', { p_init_data: as(id), p_room_id: friends.id })).santa;
      assert.ok(s.receiver, `у ${id} есть получатель`);
      assert.notEqual(s.receiver.id, id, 'не сам себе');
      assert.ok(ids.includes(s.receiver.id));
      receivers.push(s.receiver.id);
    }
    assert.equal(new Set(receivers).size, ids.length, 'каждому достался ровно один Санта');
    const outsider = (await rpc('wl_bootstrap', { p_init_data: as(1005), p_room_id: friends.id })).santa;
    assert.equal(outsider.receiver, null);
    assert.equal(outsider.joined, false);
    const { rows } = await db.query("select count(*)::int as n from app.notifications where text like '🎅 Тайный Санта в%'");
    assert.equal(rows[0].n, 4, 'каждому участнику — его пара в личку');
  });

  test('отмена убирает жеребьёвку', async () => {
    const res = await santa(1001, 'cancel');
    assert.equal(res, null);
  });
});

describe('дни рождения', () => {
  let room;
  const notes = async (userId) =>
    (await db.query('select text from app.notifications where user_id = $1 order by id', [userId])).rows.map((r) => r.text);
  const sql = async (text, params = []) => (await db.query(text, params)).rows;

  before(async () => {
    room = await rpc('wl_create_room', { p_init_data: as(1006), p_name: 'ДР в отделе', p_currency: 'RUB', p_occasion: 'birthdays' });
    for (const id of [1007, 1008]) await rpc('wl_join_room', { p_init_data: as(id), p_invite_code: room.invite_code });
  });

  test('повод компании: по умолчанию Новый год, менять может только создатель', async () => {
    assert.equal(room.occasion, 'birthdays');
    const boot = await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: friends.id });
    assert.equal(boot.room.occasion, 'new_year');
    await rejects(rpc('wl_set_room_occasion', { p_init_data: as(1007), p_room_id: room.id, p_occasion: 'new_year' }), {
      message: /создатель/,
    });
    await rejects(rpc('wl_set_room_occasion', { p_init_data: as(1006), p_room_id: room.id, p_occasion: 'easter' }), { message: /повод/ });
    const back = await rpc('wl_set_room_occasion', { p_init_data: as(1006), p_room_id: room.id, p_occasion: 'new_year' });
    assert.equal(back.occasion, 'new_year');
    await rpc('wl_set_room_occasion', { p_init_data: as(1006), p_room_id: room.id, p_occasion: 'birthdays' });
  });

  test('Тайный Санта — только в новогодних компаниях', async () => {
    const boot = await rpc('wl_bootstrap', { p_init_data: as(1006), p_room_id: room.id });
    assert.equal(boot.santa, null);
    await rejects(rpc('wl_santa', { p_init_data: as(1006), p_room_id: room.id, p_action: 'open', p_budget: null }), {
      message: /новогодних/,
    });
  });

  test('дата рождения: день и месяц, 29 февраля можно, 30-го — нет; видят участники компании', async () => {
    await rejects(rpc('wl_set_birthday', { p_init_data: as(1007), p_month: 2, p_day: 30 }), { message: /Такой даты нет/ });
    await rejects(rpc('wl_set_birthday', { p_init_data: as(1007), p_month: 3, p_day: null }), { message: /и день, и месяц/ });
    const leap = await rpc('wl_set_birthday', { p_init_data: as(1007), p_month: 2, p_day: 29 });
    assert.equal(leap.birthday, '02-29');
    const me = await rpc('wl_set_birthday', { p_init_data: as(1007), p_month: 3, p_day: 15 });
    assert.equal(me.birthday, '03-15');

    const boot = await rpc('wl_bootstrap', { p_init_data: as(1008), p_room_id: room.id });
    assert.equal(boot.members.find((m) => m.id === 1007).birthday, '03-15');
    const friend = await rpc('wl_friend', { p_init_data: as(1008), p_room_id: room.id, p_friend_id: 1007 });
    assert.equal(friend.friend.birthday, '03-15');
    assert.equal((await rpc('wl_bootstrap', { p_init_data: as(1007), p_room_id: room.id })).me.birthday, '03-15');
  });

  test('ближайший и прошедший день рождения, 29 февраля в невисокосный год — 28-го', async () => {
    const [r] = await sql(`select
      app.next_birthday(2, 29, '2027-01-10')::text as leap,
      app.next_birthday(2, 29, '2028-01-10')::text as leap28,
      app.next_birthday(3, 15, '2027-03-15')::text as today,
      app.next_birthday(3, 15, '2027-03-16')::text as next_year,
      app.last_birthday(12, 31, '2027-06-01')::text as last`);
    assert.deepEqual(r, { leap: '2027-02-28', leap28: '2028-02-29', today: '2027-03-15', next_year: '2028-03-15', last: '2026-12-31' });
  });

  test('напоминания: за неделю — всем, кроме именинника; в сам день — поздравление', async () => {
    await db.query('delete from app.notifications');
    await db.query("select app.daily_reminders('2027-03-08')");
    assert.ok((await notes(1006)).some((t) => /Через 7 дней день рождения: Пётр \(«ДР в отделе»\)\. Загляните в вишлист/.test(t)));
    assert.ok((await notes(1008)).some((t) => /Через 7 дней день рождения: Пётр/.test(t)));
    const petr = await notes(1007);
    assert.ok(!petr.some((t) => /день рождения: Пётр/.test(t)), 'имениннику о его сборе не пишем');
    assert.ok(petr.some((t) => /7 дней ваш день рождения, а вишлист в «ДР в отделе» пока пустой/.test(t)));

    await db.query('delete from app.notifications');
    await db.query("select app.daily_reminders('2027-03-15')");
    assert.deepEqual(await notes(1007), ['🎉 С днём рождения, Пётр! Пусть сбудется всё из вишлиста 🎁']);
  });

  test('через неделю после дня рождения сбор закрывается, купленное и забронированное — подарено', async () => {
    const save = (title, price) =>
      rpc('wl_save_gift', { p_init_data: as(1007), p_room_id: room.id, p_gift_id: null, p_title: title, p_price: price, p_emoji: null, p_link: null });
    const scarf = await save('Шарф', 1500);
    const mug = await save('Кружка с котом', 700);
    const lamp = await save('Лампа', 9000);
    for (const [id, amount] of [[1006, 1000], [1008, 800]]) {
      await rpc('wl_set_pledge', { p_init_data: as(id), p_room_id: room.id, p_friend_id: 1007, p_amount: amount });
    }
    for (const id of [1006, 1008]) {
      await rpc('wl_vote', { p_init_data: as(id), p_room_id: room.id, p_friend_id: 1007, p_gift_id: scarf.id, p_on: true });
    }
    await rpc('wl_reserve_gift', { p_init_data: as(1008), p_room_id: room.id, p_gift_id: mug.id, p_reserve: true });
    await rpc('wl_pool_purchase', { p_init_data: as(1006), p_room_id: room.id, p_friend_id: 1007, p_action: 'take' });
    // всё это было до дня рождения 15 марта
    for (const table of ['pledges', 'reservations']) {
      await db.query(`update app.${table} set created_at = '2027-03-01' where room_id = $1`, [room.id]);
    }

    const pool = async () => (await sql('select count(*)::int as n from app.pledges where room_id = $1', [room.id]))[0].n;
    await db.query("select app.daily_reminders('2027-03-20')");
    assert.equal(await pool(), 2, 'первую неделю после праздника сбор не трогаем');
    await db.query("select app.daily_reminders('2027-03-22')");
    assert.equal(await pool(), 2, 'покупку ещё делают — ждём');

    await rpc('wl_pool_purchase', { p_init_data: as(1006), p_room_id: room.id, p_friend_id: 1007, p_action: 'bought' });
    await db.query('delete from app.notifications');
    await db.query("select app.daily_reminders('2027-03-23')");
    assert.equal(await pool(), 0);
    const left = await sql(
      `select (select count(*) from app.votes where room_id = $1)::int as votes,
              (select count(*) from app.pool_purchases where room_id = $1)::int as purchases,
              (select count(*) from app.reservations where room_id = $1)::int as reservations`,
      [room.id],
    );
    assert.deepEqual(left[0], { votes: 0, purchases: 0, reservations: 0 });
    const mine = (await rpc('wl_bootstrap', { p_init_data: as(1007), p_room_id: room.id })).gifts;
    const received = Object.fromEntries(mine.map((g) => [g.id, g.received]));
    assert.deepEqual([received[scarf.id], received[mug.id], received[lamp.id]], [true, true, false]);
    assert.match((await notes(1007))[0], /отметили подаренным: .*Кружка с котом.*Шарф/);

    // новый сбор — уже к следующему дню рождения: его не трогаем
    await rpc('wl_set_pledge', { p_init_data: as(1008), p_room_id: room.id, p_friend_id: 1007, p_amount: 500 });
    await db.query("update app.pledges set created_at = '2027-03-24' where room_id = $1", [room.id]);
    await db.query("select app.daily_reminders('2027-04-20')");
    assert.equal(await pool(), 1);
  });
});

describe('сколько переводить покупателю', () => {
  let room;
  const gifts = {};
  const friend = (id) => rpc('wl_friend', { p_init_data: as(id), p_room_id: room.id, p_friend_id: 1003 });
  const purchase = (id, action) => rpc('wl_pool_purchase', { p_init_data: as(id), p_room_id: room.id, p_friend_id: 1003, p_action: action });
  const mark = (id, done) => rpc('wl_mark_transfer', { p_init_data: as(id), p_room_id: room.id, p_friend_id: 1003, p_done: done });

  before(async () => {
    room = await rpc('wl_create_room', { p_init_data: as(1002), p_name: 'Переводы', p_currency: 'RUB', p_occasion: 'new_year' });
    for (const id of [1003, 1004, 1005]) await rpc('wl_join_room', { p_init_data: as(id), p_invite_code: room.invite_code });
    for (const [title, price] of [['Сумка', 1500], ['Шарф', 900]]) {
      gifts[title] = await rpc('wl_save_gift', {
        p_init_data: as(1003), p_room_id: room.id, p_gift_id: null, p_title: title, p_price: price, p_emoji: null, p_link: null,
      });
    }
    for (const [id, amount] of [[1002, 1000], [1004, 800]]) {
      await rpc('wl_set_pledge', { p_init_data: as(id), p_room_id: room.id, p_friend_id: 1003, p_amount: amount });
      await rpc('wl_vote', { p_init_data: as(id), p_room_id: room.id, p_friend_id: 1003, p_gift_id: gifts['Сумка'].id, p_on: true });
    }
    await purchase(1002, 'take');
  });

  test('каждый платит пропорционально взносу, с округлением вверх', async () => {
    // собрали 1800, сумка стоит 1500: Катя 800 × 1500 / 1800 = 666,67 → 667
    const katya = (await friend(1004)).purchase;
    assert.equal(katya.cost, 1500);
    assert.equal(katya.my_share, 667);
    assert.equal(katya.transferred, false);
    assert.equal(katya.transfers, null, 'список переводов видит только покупатель');
    assert.deepEqual([katya.transfers_done, katya.transfers_total], [0, 1]);
    const misha = (await friend(1002)).purchase;
    assert.equal(misha.my_share, 834);
    assert.deepEqual(misha.transfers.map((t) => [t.first_name, t.done]), [['Катя', false]]);
    const max = (await friend(1005)).purchase;
    assert.equal(max.my_share, null, 'не участнику сбора — ничего');
    assert.equal(max.transfers_done, null);

    const due = (await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: room.id })).members.find((m) => m.id === 1003).transfer_due;
    assert.deepEqual(due, { amount: 667, buyer: 'Миша' });
    const own = (await rpc('wl_bootstrap', { p_init_data: as(1002), p_room_id: room.id })).members.find((m) => m.id === 1003).transfer_due;
    assert.equal(own, null, 'покупателю переводить некому');
  });

  test('«я перевёл»: покупатель видит отметку и получает сообщение', async () => {
    await rejects(mark(1002, true), { message: /Покупаете вы/ });
    await rejects(mark(1005, true), { message: /участники сбора/ });
    await db.query('delete from app.notifications');
    const res = await mark(1004, true);
    assert.equal(res.purchase.transferred, true);
    const { rows } = await db.query('select text from app.notifications where user_id = 1002');
    assert.match(rows[0].text, /Катя перевёл\(а\) свою часть \(кому: Оля\)/);
    assert.deepEqual((await friend(1002)).purchase.transfers.map((t) => t.done), [true]);
    const members = (await rpc('wl_bootstrap', { p_init_data: as(1004), p_room_id: room.id })).members;
    assert.equal(members.find((m) => m.id === 1003).transfer_due, null);

    await mark(1004, false);
    assert.equal((await friend(1004)).purchase.transferred, false);
  });

  test('если покупатель отказался, отметки начинаются с нуля', async () => {
    await mark(1004, true);
    await purchase(1002, 'release');
    await purchase(1004, 'take');
    const misha = (await friend(1002)).purchase;
    assert.equal(misha.transferred, false);
    assert.equal(misha.my_share, 834);
    await purchase(1004, 'release');
    await purchase(1002, 'take');
  });

  test('после Нового года сбор и Тайный Санта прошлого года закрываются', async () => {
    await rpc('wl_reserve_gift', { p_init_data: as(1005), p_room_id: room.id, p_gift_id: gifts['Шарф'].id, p_reserve: true });
    await purchase(1002, 'bought');
    await rpc('wl_santa', { p_init_data: as(1002), p_room_id: room.id, p_action: 'open', p_budget: null });
    for (const table of ['pledges', 'reservations', 'santa']) {
      await db.query(`update app.${table} set created_at = '2026-12-20' where room_id = $1`, [room.id]);
    }
    const left = async () =>
      (await db.query(
        `select (select count(*) from app.pledges where room_id = $1)::int as pledges,
                (select count(*) from app.santa where room_id = $1)::int as santa`,
        [room.id],
      )).rows[0];

    await db.query("select app.daily_reminders('2027-01-05')");
    assert.deepEqual(await left(), { pledges: 2, santa: 1 }, 'праздники ещё идут');
    await db.query('delete from app.notifications');
    await db.query("select app.daily_reminders('2027-01-08')");
    assert.deepEqual(await left(), { pledges: 0, santa: 0 });
    const mine = (await rpc('wl_bootstrap', { p_init_data: as(1003), p_room_id: room.id })).gifts;
    assert.ok(mine.every((g) => g.received), 'сумка куплена сбором, шарф забронирован — оба подарены');
    const { rows } = await db.query('select text from app.notifications where user_id = 1003');
    assert.match(rows[0].text, /С Новым годом! В «Переводы» отметили подаренным: .*Шарф.*Сумка/);
  });
});

describe('этапы сбора, ответственный, сроки', () => {
  let room;
  const gifts = {};
  const setToday = (date) => db.query("update app.settings set value = $1 where key = 'today'", [date]);
  const friend = (me, id) => rpc('wl_friend', { p_init_data: as(me), p_room_id: room.id, p_friend_id: id });
  const pledge = (me, id, amount) => rpc('wl_set_pledge', { p_init_data: as(me), p_room_id: room.id, p_friend_id: id, p_amount: amount });
  const vote = (me, id, title) =>
    rpc('wl_vote', { p_init_data: as(me), p_room_id: room.id, p_friend_id: id, p_gift_id: gifts[title].id, p_on: true });
  const addGift = async (owner, title, price) => {
    gifts[title] = await rpc('wl_save_gift', {
      p_init_data: as(owner), p_room_id: room.id, p_gift_id: null, p_title: title, p_price: price, p_emoji: null, p_link: null,
    });
  };
  const notes = async (userId) =>
    (await db.query('select text, open from app.notifications where user_id = $1 order by id', [userId])).rows;

  before(async () => {
    await setToday('2026-12-05');
    room = await rpc('wl_create_room', { p_init_data: as(1006), p_name: 'Этапы', p_currency: 'RUB', p_occasion: 'new_year' });
    for (const id of [1005, 1007, 1008]) await rpc('wl_join_room', { p_init_data: as(id), p_invite_code: room.invite_code });
    await addGift(1006, 'Кружка', 500);
    await addGift(1006, 'Лампа', 2000);
  });

  test('сроки от праздника и этапы: сбор → выбор → покупка', async () => {
    let s = (await friend(1007, 1006)).stage;
    assert.deepEqual(
      [s.stage, s.holiday, s.collect_until, s.vote_until, s.buy_until, s.votes_open],
      ['collecting', '2027-01-01', '2026-12-20', '2026-12-23', '2026-12-28', true],
    );
    await pledge(1007, 1006, 300);
    s = (await friend(1007, 1006)).stage;
    assert.equal(s.stage, 'collecting', '300 < 500 — пока ни на что не хватает');
    assert.equal(s.organizer_is_me, true, 'первый скинувшийся — ответственный');
    await pledge(1008, 1006, 400);
    assert.equal((await friend(1008, 1006)).stage.stage, 'choosing');
    await vote(1007, 1006, 'Кружка');
    s = (await friend(1007, 1006)).stage;
    assert.deepEqual([s.stage, s.i_voted, s.voted_count, s.supporter_count], ['choosing', true, 1, 2]);
    await vote(1008, 1006, 'Кружка');
    s = (await friend(1008, 1006)).stage;
    assert.equal(s.stage, 'buying', 'все проголосовали');
    assert.deepEqual(s.final_gifts.map((g) => g.title), ['Кружка']);
    assert.equal(s.organizer_is_me, false);
    const member = (await rpc('wl_bootstrap', { p_init_data: as(1008), p_room_id: room.id })).members.find((m) => m.id === 1006);
    assert.equal(member.pool.stage, 'buying');
  });

  test('ответственный передаёт роль, ему приходит сообщение с кнопкой', async () => {
    await rejects(rpc('wl_set_organizer', { p_init_data: as(1008), p_room_id: room.id, p_friend_id: 1006, p_user_id: 1008 }), {
      message: /только ответственный/,
    });
    await rejects(rpc('wl_set_organizer', { p_init_data: as(1007), p_room_id: room.id, p_friend_id: 1006, p_user_id: 1005 }), {
      message: /участник сбора/,
    });
    await db.query('delete from app.notifications');
    const res = await rpc('wl_set_organizer', { p_init_data: as(1007), p_room_id: room.id, p_friend_id: 1006, p_user_id: 1008 });
    assert.deepEqual(res.supporters.filter((s) => s.is_organizer).map((s) => s.first_name), ['Гость']);
    const [note] = await notes(1008);
    assert.match(note.text, /Теперь вы отвечаете за сбор \(кому: Ирина\)/);
    assert.equal(note.open, `f${room.id.replaceAll('-', '')}_1006`);
  });

  test('по сроку голосование закрывается, без голосов покупаем то, на что хватает', async () => {
    await addGift(1007, 'Носки', 300);
    await addGift(1007, 'Книга', 800);
    await pledge(1006, 1007, 1000);
    assert.equal((await friend(1006, 1007)).stage.stage, 'choosing');
    await setToday('2026-12-24');
    await rejects(vote(1006, 1007, 'Носки'), { message: /закрыто по сроку/ });
    const s = (await friend(1006, 1007)).stage;
    assert.deepEqual([s.stage, s.votes_open], ['buying', false]);
    assert.deepEqual(s.final_gifts.map((g) => g.title), ['Носки'], 'Носки 300 + Книга 800 > 1000 — только носки');
    const res = await rpc('wl_pool_purchase', { p_init_data: as(1006), p_room_id: room.id, p_friend_id: 1007, p_action: 'take' });
    assert.deepEqual(res.purchase.gifts.map((g) => g.title), ['Носки']);
    await setToday('2026-12-05');
  });

  test('план Б: подарить деньгами и попросить добавить подарки подешевле', async () => {
    await addGift(1008, 'Велосипед', 50000);
    await pledge(1006, 1008, 1000);
    await pledge(1005, 1008, 500);
    assert.equal((await friend(1006, 1008)).stage.stage, 'collecting');

    await db.query('delete from app.notifications');
    await rpc('wl_nudge_recipient', { p_init_data: as(1005), p_room_id: room.id, p_friend_id: 1008 });
    assert.equal((await notes(1008)).length, 0, 'сразу бот не пишет — совет уйдёт утренней рассылкой');
    await db.query("select app.wishlist_tips('2026-12-05')");
    const [nudge] = await notes(1008);
    assert.match(nudge.text, /^💡 Совет для вишлиста в «Этапы»: добавьте пару подарков подешевле/);
    assert.ok(!/друз.* хотят|сбор|Ирина|Макс|1000|500/.test(nudge.text), 'ни слова о сборе');
    // тот же совет за 16 дней до праздника получают все, у кого есть вишлист, — по нему ничего не понять
    await addGift(1005, 'Шарф', 700);
    await db.query('delete from app.notifications');
    await db.query("select app.wishlist_tips('2026-12-16')");
    assert.equal((await notes(1005))[0].text, nudge.text, 'у Макса сбора нет, а совет тот же');
    await rejects(rpc('wl_nudge_recipient', { p_init_data: as(1006), p_room_id: room.id, p_friend_id: 1008 }), { message: /на этой неделе/ });
    assert.ok((await friend(1006, 1008)).stage.nudged_at);

    await rpc('wl_pool_purchase', { p_init_data: as(1006), p_room_id: room.id, p_friend_id: 1008, p_action: 'take_money' });
    const buyer = (await friend(1006, 1008)).purchase;
    assert.deepEqual([buyer.kind, buyer.cost, buyer.my_share], ['money', 1500, 1000]);
    const other = (await friend(1005, 1008)).purchase;
    assert.deepEqual([other.cost, other.my_share], [null, 500], 'сумму сбора видит только тот, кто передаёт деньги');
    assert.match((await notes(1005)).at(-1).text, /предлагает подарить деньгами/);
  });

  test('«спасибо» от именинника доходит до участников сбора, не раскрывая их', async () => {
    await db.query('delete from app.notifications');
    assert.equal(await rpc('wl_say_thanks', { p_init_data: as(1008), p_room_id: room.id, p_text: '  ' }), true);
    for (const id of [1005, 1006]) assert.match((await notes(id))[0].text, /Гость благодарит за подарок \(«Этапы»\): Спасибо огромное/);
    assert.equal((await notes(1007)).length, 0, 'кто не скидывался — тому не пишем');
    assert.equal(
      await rpc('wl_say_thanks', { p_init_data: as(1005), p_room_id: room.id, p_text: 'ура' }),
      true,
      'Максу никто не дарил, но ответ тот же — по нему не понять, был ли сбор',
    );
    await rpc('wl_say_thanks', { p_init_data: as(1008), p_room_id: room.id, p_text: 'ещё раз' });
    await rpc('wl_say_thanks', { p_init_data: as(1008), p_room_id: room.id, p_text: 'и ещё' });
    await rejects(rpc('wl_say_thanks', { p_init_data: as(1008), p_room_id: room.id, p_text: 'хватит' }), { message: /завтра/ });
  });

  test('напоминания по этапам: ответственному и остальным — свои', async () => {
    // у Ирины: все проголосовали за кружку, покупку никто не взял; ответственный — Гость
    await db.query('delete from app.notifications');
    await db.query("select app.daily_reminders('2026-12-24')"); // за 8 дней
    const guest = (await notes(1008)).find((n) => /кому: Ирина/.test(n.text));
    assert.match(guest.text, /Вы отвечаете за сбор — возьмите покупку/);
    assert.equal(guest.open, `f${room.id.replaceAll('-', '')}_1006`);
    const petr = (await notes(1007)).find((n) => /кому: Ирина/.test(n.text));
    assert.match(petr.text, /Кто купит\?/);
    // у Петра покупку взяли, Ирина покупает: за 3 дня — отметить «Куплено»
    await db.query('delete from app.notifications');
    await db.query("select app.daily_reminders('2026-12-29')");
    assert.ok((await notes(1006)).some((n) => /Вы покупаете подарок \(кому: Пётр/.test(n.text)));
  });
});
