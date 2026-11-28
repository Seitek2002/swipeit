import { DEFAULT_WISHLIST_NAME } from "@swipeit/core/logic/wishlists";
import { toDateKey } from "@swipeit/core/format";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { errorsDaily, funnelDaily, users } from "../src/db/schema";
import {
  buildPilotReport,
  formatPilot,
  type PilotData,
  type PilotOptions,
  readPilot,
  TELEGRAM_LIMIT,
} from "../src/domains/funnel/pilot";
import { formatFunnel, readFunnel } from "../src/domains/funnel/report";
import { NOW, testCatalog } from "./contract/client";
import { createTestDb, resetDb } from "./db";
import { createTestServer, makeClock, type TestUser } from "./server";

// Отчёт пилота одной командой (auto-tasks-metrics-1 M03).
const database = createTestDb();
afterAll(() => database.close());

let clock: ReturnType<typeof makeClock>;
let server: Awaited<ReturnType<typeof createTestServer>>;
beforeEach(async () => {
  await resetDb(database);
  clock = makeClock();
  server = await createTestServer(database, clock);
});
afterEach(() => server.close());

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const TITLE = "Секретный офис";

const report = async (options: Partial<PilotOptions> = {}) => {
  const result = await buildPilotReport(database.db, {
    since: toDateKey(NOW),
    now: clock.now(),
    timeZone: "Asia/Bishkek",
    ...options,
  });
  if (!result.ok) throw new Error(result.message);
  return result.text;
};

const swipeLikes = async (user: TestUser, count: number) => {
  const { products } = await testCatalog();
  for (const product of products.slice(0, count)) {
    await server.request(user, "POST", "/swipes", {
      productId: product.id,
      decision: "like",
      context: { kind: "self" },
    });
  }
};

const newVia = async (via: string, name: string): Promise<TestUser> => {
  const created = (
    await server.request(null, "POST", "/users", { via })
  ).json() as { me: { id: string }; token: string };
  const user = { id: created.me.id, token: created.token };
  await server.request(user, "PATCH", "/me", { name });
  return user;
};

// Офис на 6: организатор и пятеро по приглашению. Через 2 ч после ссылки
// вступили, жеребьёвка, через 1 ч пятеро открыли письмо, двое купили. Один
// отправил свой вишлист, и его открыл человек не из игры.
const office = async (exchangeDate = "2026-12-25") => {
  const owner = await server.newUser({ name: "Айгерим" });
  const created = (
    await server.request(owner, "POST", "/santa", {
      title: TITLE,
      budget: 2000,
      exchangeDate,
      participantIds: [],
    })
  ).json() as { game: { id: string } };
  const id = created.game.id;
  const { code } = (
    await server.request(owner, "POST", "/share-links", {
      kind: "santa",
      targetId: id,
    })
  ).json() as { code: string };
  clock.advance(2 * HOUR);
  const members: TestUser[] = [];
  for (const name of ["Азамат", "Нурай", "Бакыт", "Данияр", "Эрмек"]) {
    const member = await newVia("santa_invite", name);
    await server.request(member, "POST", `/santa/${id}/join`);
    members.push(member);
  }
  const sharer = members[0] as TestUser;
  await swipeLikes(sharer, 5);
  const share = (
    await server.request(sharer, "POST", "/wishlist/share")
  ).json() as { code: string };
  const outsider = await newVia("feed", "Чужой");
  await server.request(outsider, "GET", `/share/${share.code}`);

  expect(
    (await server.request(owner, "POST", `/santa/${id}/draw`)).statusCode,
  ).toBe(200);
  clock.advance(HOUR);
  const openers = [owner, ...members.slice(0, 4)];
  for (const person of openers) {
    await server.request(person, "POST", `/santa/${id}/open`);
  }
  for (const person of openers.slice(0, 2)) {
    await server.request(person, "POST", `/santa/${id}/bought`, {
      bought: true,
    });
  }
  return { id, code, owner, members, outsider, shareCode: share.code };
};

describe("отчёт пилота (M03)", () => {
  it("игра офиса: вступили, письма, покупки, сроки, когорта; без id, имён, названия и кода", async () => {
    const game = await office();
    const text = await report({ gameCode: game.code });

    expect(text).toContain("Санта — игра по коду, обмен 25.12.2026");
    expect(text).toContain(
      "вступили 6 из 6 (100%) позванных; от ссылки до вступления — 2 ч (медиана)",
    );
    expect(text).toContain(
      "открыли письмо 5 из 6 (83%); от жеребьёвки до письма — 1 ч (медиана)",
    );
    expect(text).toContain(
      "купили 2 из 6 (33%), из них до обмена 2, из вишлиста подопечного 0",
    );
    // Снимок при жеребьёвке (M04): вишлист был только у одного.
    expect(text).toMatch(
      /к жеребьёвке: с вишлистом 1 из 6 \(17%\), 3\+ желания в бюджете \d из 6 \(\d+%\), позваны и не вступили 0/,
    );
    expect(text).toContain("к жеребьёвке без вишлиста: 5");
    // Пятеро вскрыли письмо (M14): число на момент вскрытия.
    expect(text).toMatch(
      /Санта открыл письмо — у подопечного 3\+ в бюджете: \d из 5 \(\d+%\), ничего в бюджете: \d/,
    );
    expect(text).not.toContain("с пустым вишлистом");
    expect(text).toMatch(
      /новых профилей: 7; из оставшихся: по приглашению в Санту 5/,
    );
    expect(text).toContain("удалили профиль: 0");
    expect(text).toContain("пришли: 5");
    expect(text).toContain("отправили свой вишлист: 1 из 5 (20%)");
    expect(text).toContain("их вишлист открыли люди не из игры: 1 из 5 (20%)");
    expect(text).toContain("заходили после обмена: обмен ещё не прошёл");
    expect(text).toContain(
      "компаний (3+ не своих человека дошли до «Решено» или жеребьёвки): 1",
    );

    // Без кода — та же игра как самая большая за период.
    expect(await report()).toContain(
      "самая большая игра периода (всего игр: 1)",
    );

    for (const secret of [
      game.id,
      game.code,
      game.shareCode,
      game.owner.id,
      game.outsider.id,
      ...game.members.map((member) => member.id),
      TITLE,
      "Айгерим",
      "Азамат",
      "Чужой",
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_LIMIT);
    expect(text).not.toMatch(/[a-z0-9]+_[a-z0-9_]+/i);
  });

  it("игра из своих профилей не видна; с includeInternal — видна", async () => {
    const game = await office();
    for (const person of [game.owner, ...game.members]) {
      await database.db
        .update(users)
        .set({ funnelInternal: true })
        .where(eq(users.id, person.id));
    }
    const plain = await report();
    expect(plain).toContain(
      "Санта — игр с не своими участниками за период нет",
    );
    expect(plain).not.toContain("вступили");
    // По коду игра найдётся, но своих в ней не считаем.
    expect(await report({ gameCode: game.code })).toContain(
      "в игре 0 чел. — меньше 5, мало данных",
    );
    const internal = await report({ includeInternal: true });
    expect(internal).toContain("Со своими профилями и репетицией");
    expect(internal).toContain("вступили 6 из 6");
    expect(internal).toContain("открыли письмо 5 из 6");
    expect(internal).toContain("купили 2 из 6");
  });

  it("игра с обменом 30 дней назад — в отчёте по коду; без кода её нет", async () => {
    clock = makeClock(NOW - 40 * DAY);
    await server.close();
    server = await createTestServer(database, clock);
    const game = await office(toDateKey(NOW - 30 * DAY));
    clock = makeClock(NOW);
    const text = await report({ gameCode: game.code });
    expect(text).toContain(
      `Санта — игра по коду, обмен ${toDateKey(NOW - 30 * DAY)
        .split("-")
        .reverse()
        .join(".")}`,
    );
    expect(text).toContain("вступили 6 из 6");
    expect(text).toContain("купили 2 из 6");
    expect(await report()).toContain(
      "Санта — игр с не своими участниками за период нет",
    );
  });

  it("код не приглашения в игру — понятная ошибка", async () => {
    const game = await office();
    for (const gameCode of ["NoSuchCode", game.shareCode]) {
      expect(
        await buildPilotReport(database.db, {
          since: toDateKey(NOW),
          now: NOW,
          timeZone: "Asia/Bishkek",
          gameCode,
        }),
      ).toEqual({ ok: false, message: "Нет приглашения в игру с таким кодом" });
    }
  });

  it("сбои за период — по-русски, без своих; со своими — все", async () => {
    await database.db.insert(errorsDaily).values([
      { day: toDateKey(NOW), code: "CONFLICT", count: 5, internal: 3 },
      { day: toDateKey(NOW), code: "INTERNAL", count: 1, internal: 0 },
      { day: toDateKey(NOW - DAY), code: "INTERNAL", count: 4, internal: 0 },
    ]);
    const text = await report();
    expect(text).toContain("конфликт 2, сбой сервера 1");
    expect(text).not.toContain("CONFLICT");
    expect(await report({ includeInternal: true })).toContain(
      "конфликт 5, сбой сервера 1",
    );
  });
});

// Игра на n человек (metrics-2 M14, M15, M21): у каждого по 3 желания в
// бюджете в «Общем», организатор и n − 1 по приглашению, жеребьёвка, все
// вскрыли письмо. empty — имена тех, кто вступает с пустым «Новый год».
const BIG_BUDGET = 1_000_000;
const NAMES = ["Айгерим", "Азамат", "Нурай", "Бакыт", "Данияр", "Эрмек"];
const fullGame = async (
  options: { empty?: string[]; exchangeDate?: string; open?: boolean } = {},
) => {
  const owner = await server.newUser({ name: NAMES[0] });
  await swipeLikes(owner, 3);
  const created = (
    await server.request(owner, "POST", "/santa", {
      title: TITLE,
      budget: BIG_BUDGET,
      exchangeDate: options.exchangeDate ?? "2026-12-25",
      participantIds: [],
    })
  ).json() as { game: { id: string } };
  const id = created.game.id;
  const { code } = (
    await server.request(owner, "POST", "/share-links", {
      kind: "santa",
      targetId: id,
    })
  ).json() as { code: string };
  const members: TestUser[] = [];
  for (const name of NAMES.slice(1)) {
    const member = await newVia("santa_invite", name);
    await swipeLikes(member, 3);
    let wishlistId: string | undefined;
    if (options.empty?.includes(name)) {
      const list = await server.request(member, "POST", "/wishlists", {
        name: LIST_NAME,
      });
      expect(list.statusCode).toBe(200);
      wishlistId = (list.json() as { id: string }).id;
    }
    const join = await server.request(
      member,
      "POST",
      `/santa/${id}/join`,
      wishlistId ? { wishlistId } : {},
    );
    expect(join.statusCode).toBe(200);
    members.push(member);
  }
  expect(
    (await server.request(owner, "POST", `/santa/${id}/draw`)).statusCode,
  ).toBe(200);
  const everyone = [owner, ...members];
  if (options.open !== false) {
    for (const person of everyone) {
      await server.request(person, "POST", `/santa/${id}/open`);
    }
  }
  return { id, code, owner, members, everyone };
};
const LIST_NAME = "Новый год";

// Санта купил первое свободное желание из письма.
const buyFromLetter = async (santa: TestUser, gameId: string) => {
  const view = (
    await server.request(santa, "GET", `/santa/${gameId}`)
  ).json() as {
    me: { ward?: { wishlist: { key: string; reserved?: boolean }[] } };
  };
  const item = view.me.ward?.wishlist.find((wish) => !wish.reserved);
  if (!item) throw new Error("в письме нечего купить");
  const bought = await server.request(
    santa,
    "POST",
    `/santa/${gameId}/bought`,
    {
      bought: true,
      itemKey: item.key,
    },
  );
  expect(bought.statusCode).toBe(200);
};

// «Мне это подарили» — на все свои активные желания.
const markAllGiven = async (user: TestUser) => {
  const { items } = (await server.request(user, "GET", "/wishlist")).json() as {
    items: { id: string; status: string }[];
  };
  for (const item of items.filter((wish) => wish.status === "active")) {
    const given = await server.request(
      user,
      "POST",
      `/wishlist/items/${item.id}/given`,
      { at: new Date(clock.now()).toISOString() },
    );
    expect(given.statusCode).toBe(200);
  }
};

describe("письмо Санты и North Star по игре (metrics-2 M14, M15)", () => {
  it("6 по 3 в бюджете → письма, покупки → все «Подарили»: письмо и «из вишлиста» не меняются", async () => {
    const game = await fullGame();
    for (const santa of game.everyone) await buyFromLetter(santa, game.id);
    const check = (text: string) => {
      expect(text).toContain(
        "Санта открыл письмо — у подопечного 3+ в бюджете: 6 из 6 (100%), ничего в бюджете: 0",
      );
      expect(text).toContain("к жеребьёвке без вишлиста: 0");
      expect(text).toContain(
        "купили 6 из 6 (100%), из них до обмена 6, из вишлиста подопечного 6",
      );
      expect(text).not.toContain("без вишлиста сейчас");
    };
    check(await report({ gameCode: game.code }));
    clock.advance(HOUR);
    for (const person of game.everyone) await markAllGiven(person);
    const after = await report({ gameCode: game.code });
    check(after);
    for (const secret of [game.id, game.code, TITLE, ...NAMES]) {
      expect(after).not.toContain(secret);
    }
  });

  it("выбран пустой «Новый год», в «Общем» 3 → «ничего в бюджете: 1»; названий вишлистов нет", async () => {
    const game = await fullGame({ empty: ["Бакыт"] });
    const text = await report({ gameCode: game.code });
    expect(text).toContain(
      "Санта открыл письмо — у подопечного 3+ в бюджете: 5 из 6 (83%), ничего в бюджете: 1",
    );
    expect(text).toContain("к жеребьёвке без вишлиста: 1");
    expect(text).not.toContain(LIST_NAME);
    expect(text).not.toContain(DEFAULT_WISHLIST_NAME);
    expect(text).not.toMatch(/[a-z0-9]+_[a-z0-9_]+/i);
  });

  it("до жеребьёвки — «без вишлиста сейчас» по выбранному вишлисту", async () => {
    const owner = await server.newUser({ name: NAMES[0] });
    await swipeLikes(owner, 3);
    const created = (
      await server.request(owner, "POST", "/santa", {
        title: TITLE,
        budget: BIG_BUDGET,
        exchangeDate: "2026-12-25",
        participantIds: [],
      })
    ).json() as { game: { id: string } };
    const { code } = (
      await server.request(owner, "POST", "/share-links", {
        kind: "santa",
        targetId: created.game.id,
      })
    ).json() as { code: string };
    for (const name of NAMES.slice(1)) {
      const member = await newVia("santa_invite", name);
      await swipeLikes(member, 3);
      const body: { wishlistId?: string } = {};
      if (name === "Бакыт") {
        body.wishlistId = (
          (
            await server.request(member, "POST", "/wishlists", {
              name: LIST_NAME,
            })
          ).json() as { id: string }
        ).id;
      }
      await server.request(
        member,
        "POST",
        `/santa/${created.game.id}/join`,
        body,
      );
    }
    const text = await report({ gameCode: code });
    expect(text).toContain("без вишлиста сейчас (по выбранному в игре): 1");
    expect(text).toContain("жеребьёвки ещё не было");
    expect(text).not.toContain("Санта открыл письмо");
  });

  it("купил из вишлиста в игре 1, «Другое» в игре 2 → в игре 2 «из вишлиста 0»", async () => {
    const first = await fullGame();
    for (const santa of first.everyone) await buyFromLetter(santa, first.id);
    expect(await report({ gameCode: first.code })).toContain(
      "из вишлиста подопечного 6",
    );
    clock.advance(HOUR);
    const created = (
      await server.request(first.owner, "POST", "/santa", {
        title: TITLE,
        budget: BIG_BUDGET,
        exchangeDate: "2026-12-25",
        participantIds: [],
      })
    ).json() as { game: { id: string } };
    const second = created.game.id;
    const { code } = (
      await server.request(first.owner, "POST", "/share-links", {
        kind: "santa",
        targetId: second,
      })
    ).json() as { code: string };
    for (const member of first.members) {
      await server.request(member, "POST", `/santa/${second}/join`);
    }
    await server.request(first.owner, "POST", `/santa/${second}/draw`);
    clock.advance(HOUR);
    for (const santa of first.everyone) {
      await server.request(santa, "POST", `/santa/${second}/open`);
      expect(
        (
          await server.request(santa, "POST", `/santa/${second}/bought`, {
            bought: true,
          })
        ).statusCode,
      ).toBe(200);
    }
    expect(await report({ gameCode: code })).toContain(
      "купили 6 из 6 (100%), из них до обмена 6, из вишлиста подопечного 0",
    );
  });

  it("с includeInternal свои покупки из вишлиста видны; под заголовком — что без своих", async () => {
    const game = await fullGame();
    for (const santa of game.everyone) await buyFromLetter(santa, game.id);
    for (const person of game.everyone) {
      await database.db
        .update(users)
        .set({ funnelInternal: true })
        .where(eq(users.id, person.id));
    }
    const text = await report({ includeInternal: true });
    expect(text).toContain("из вишлиста подопечного 6");
    expect(text).toContain(
      "Новые и удалённые профили, Telegram, возвраты и цели PRD — без своих: их шаги не пишутся.",
    );
    expect(await report()).not.toContain("без своих: их шаги");
  });
});

describe("заходили после обмена (metrics-2 M21)", () => {
  it("6 участников: двое заходили через 2 дня после обмена, один из них — и через 8 → «2 из 6» и «1 из 6»", async () => {
    // NOW — 28.11; обмен 01.12.
    const game = await fullGame({ exchangeDate: "2026-12-01", open: false });
    const before = await report({ gameCode: game.code });
    expect(before).not.toContain("заходившие после обмена");
    const [first, second] = game.members as [TestUser, TestUser];
    clock.advance(5 * DAY);
    for (const person of [first, second]) {
      await server.request(person, "GET", "/me");
    }
    clock.advance(6 * DAY);
    await server.request(first, "GET", "/me");
    const text = await report({ gameCode: game.code });
    expect(text).toContain(
      "участники игры, заходившие после обмена: 2 из 6 (33%)",
    );
    expect(text).toContain("через 7+ дней после обмена: 1 из 6 (17%)");
    for (const secret of [
      game.id,
      game.code,
      ...game.everyone.map((p) => p.id),
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe("люди: одно «новых профилей», честное «удалили» (metrics-2 M19)", () => {
  it("профиль без ссылок удалён → «удалили профиль: 1», «новых профилей» не уменьшилось", async () => {
    await newVia("feed", "Айгерим");
    const gone = await newVia("feed", "Азамат");
    expect(await report()).toContain(
      "новых профилей: 2; из оставшихся: из ленты 2",
    );
    expect((await server.request(gone, "DELETE", "/me")).statusCode).toBe(200);
    // На профиль ничего не ссылалось — строки больше нет.
    expect(
      await database.db.select().from(users).where(eq(users.id, gone.id)),
    ).toEqual([]);
    const text = await report();
    expect(text).toContain("новых профилей: 2; из оставшихся: из ленты 1");
    expect(text).toContain("удалили профиль: 1");
  });

  it("свой профиль удалён — не в счёт", async () => {
    const team = await newVia("feed", "Айгерим");
    await database.db
      .update(users)
      .set({ funnelInternal: true })
      .where(eq(users.id, team.id));
    await server.request(team, "DELETE", "/me");
    expect(await report()).toContain("удалили профиль: 0");
  });

  it("«вошли через Telegram» — из счётчиков дня, а не из привязок", async () => {
    await database.db.insert(funnelDaily).values([
      { day: toDateKey(NOW), step: "telegram_linked", count: 2 },
      { day: toDateKey(NOW), step: "telegram_restored", count: 1 },
    ]);
    const text = await report();
    expect(text).toContain("вошли через Telegram: 3");
    expect(text).toContain("вернули профиль через Telegram: 1");
  });

  it("воронка и отчёт пилота за один день дают одно «новых профилей»", async () => {
    await newVia("feed", "Айгерим");
    const gone = await newVia("santa_invite", "Азамат");
    await server.newUser({ name: "Нурай" });
    await server.request(gone, "DELETE", "/me");
    const funnel = await readFunnel(database.db, 1, clock.now());
    const created = funnel
      .filter((row) => row.step === "profile_created")
      .reduce((sum, row) => sum + row.count, 0);
    expect(created).toBe(3);
    const pilot = await readPilot(database.db, {
      since: toDateKey(NOW),
      now: clock.now(),
      timeZone: "Asia/Bishkek",
    });
    if (!pilot.ok) throw new Error(pilot.message);
    expect(pilot.data.people.created).toBe(created);
    expect(pilot.data.people.deleted).toBe(1);
    expect(formatFunnel(funnel, 1)).toMatch(
      /удалили профиль\s+1\s+1 {2}\(profile_deleted\)/,
    );
  });
});

// Самый длинный отчёт, какой бывает: все via, все причины бота, сбои каждый
// день месяца, снимок и шаги M10.
const longest: PilotData = {
  since: "2026-12-01",
  until: "2026-12-31",
  includeInternal: true,
  botEnabled: true,
  people: {
    byVia: [
      "feed",
      "wishlist_link",
      "reservation",
      "santa_invite",
      "plan_invite",
      "pick_link",
      null,
      "something_new",
    ].map((via, index) => ({ via, count: 1000 + index })),
    created: 9999,
    idle: 9999,
    deleted: 9999,
    telegram: 9999,
    merged: 9999,
    restored: 9999,
    returnedD1: 9999,
    returnedD7: 9999,
  },
  santa: {
    byCode: false,
    gamesInPeriod: 999,
    exchangeDate: "2026-12-25",
    exchangePassed: true,
    drawn: true,
    invited: 9999,
    joined: 9999,
    joinHours: 9999,
    opened: 9999,
    openHours: 0.2,
    bought: 9999,
    boughtBeforeExchange: 9999,
    boughtFromWishlist: 9999,
    noWishlistNow: 9999,
    atOpen: { opened: 9999, enough: 9999, none: 9999 },
    returnedAfterExchange: { any: 9999, week: 9999 },
    removed: 9999,
    snapshot: {
      members: 9999,
      invitedDropped: 9999,
      withWishlist: 9999,
      enoughInBudget: 9999,
    },
    bot: {
      sent: 9999,
      waiting: 9999,
      failed: 9999,
      reasons: [
        "blocked",
        "no_chat",
        "disabled",
        "network",
        "sender",
        "http_500",
        "http_429",
        "unknown",
      ].map((reason) => ({ reason, count: 999 })),
    },
  },
  cohort: {
    size: 9999,
    shared: 9999,
    outsiders: 9999,
    plans: 9999,
    returned: 9999,
  },
  goals: {
    companies: 99,
    steps: {
      first_swipe: 9999,
      first_swipe_feed: 9999,
      first_swipe_10s: 9999,
      swipes_20: 9999,
      wishlist_shared: 9999,
      share_with_birthday: 9999,
      share_channel_system: 9999,
      share_channel_copy: 9999,
      share_channel_qr: 9999,
    },
  },
  errors: {
    byCode: [
      "INTERNAL",
      "RATE_LIMITED",
      "UNAUTHORIZED",
      "FORBIDDEN",
      "CONFLICT",
      "VALIDATION",
      "NOT_FOUND",
      "HEALTH_503",
      "SOMETHING_ELSE",
    ].map((code) => ({ code, count: 99_999 })),
    byDay: Array.from({ length: 31 }, (_, index) => ({
      day: `2026-12-${String(index + 1).padStart(2, "0")}`,
      count: 9999,
    })),
  },
};

describe("текст отчёта пилота", () => {
  it("самый длинный отчёт влезает в одно сообщение Telegram, без snake_case", () => {
    const text = formatPilot(longest);
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_LIMIT);
    expect(text).not.toMatch(/[a-z0-9]+_[a-z0-9_]+/i);
    expect(text).toContain("к жеребьёвке: с вишлистом");
    expect(text).toContain("из вишлиста подопечного 9999");
    expect(text).toContain("участники игры, заходившие после обмена");
    expect(text).toContain("Новые и удалённые профили, Telegram");
    expect(text).toContain(
      "пустые дубли, брошенные при входе через Telegram: 9999",
    );
    expect(text).toContain(
      "вернулись на другой день и позже: 9999, через неделю и позже: 9999",
    );
  });

  it("маленькая игра и маленькая когорта — «мало данных», без долей", () => {
    const santa = longest.santa;
    if (!santa) throw new Error("нет игры в образце");
    const text = formatPilot({
      ...longest,
      santa: { ...santa, joined: 3, invited: 3, opened: 1, bought: 1 },
      cohort: { size: 4, shared: 1, outsiders: 0, plans: 0, returned: 1 },
      goals: { companies: 0, steps: { first_swipe_feed: 2 } },
    });
    expect(text).toContain("в игре 3 чел. — меньше 5, мало данных");
    expect(text).not.toContain("купили 1 из 3");
    expect(text).toContain("пришли 4 чел. — меньше 5, мало данных");
    expect(text).toContain(
      "первый свайп за 10 секунд: мало данных (2 чел. из ленты)",
    );
  });

  it("бот выключен — так и написано", () => {
    expect(formatPilot({ ...longest, botEnabled: false })).toContain(
      "бот выключен: сообщения только в журнале",
    );
  });
});
