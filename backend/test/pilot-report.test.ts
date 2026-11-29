import { DEFAULT_WISHLIST_NAME } from "@swipeit/core/logic/wishlists";
import { toDateKey } from "@swipeit/core/format";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  errorsDaily,
  funnelDaily,
  identities,
  notifications,
  santaGames,
  santaInviteOpens,
  sessions,
  users,
} from "../src/db/schema";
import { makeFriends } from "../src/domains/friends/handlers";
import { formatLive, readLive } from "../src/domains/funnel/live";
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

// Браузер телефона и боты превью мессенджеров.
const PHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const BOTS = [
  "TelegramBot (like TwitterBot)",
  "WhatsApp/2.23.20.0 A",
  "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
];

// Превью /s/<код> — куда оно переводит (location.replace).
const previewTarget = async (code: string, userAgent = PHONE) => {
  const html = (
    await server.app.inject({
      method: "GET",
      url: `/s/${code}`,
      headers: { "user-agent": userAgent },
    })
  ).body;
  const target = /location\.replace\(("[^"]*")\)/.exec(html)?.[1];
  expect(target).toBeDefined();
  return new URL(JSON.parse(target ?? '""') as string);
};

// Ссылка из чата — как в продакшене (metrics-5 M29): /s/<код> → превью →
// /santa/join/?id=<игра>&s=<код>. Экран открывается по id, а фронт один раз
// в фоне шлёт GET /share/:code — с профилем, если он есть. Возвращает id.
const fromChat = async (code: string, user: null | TestUser = null) => {
  const target = await previewTarget(code);
  expect(target.pathname).toBe("/santa/join/");
  const s = target.searchParams.get("s") ?? "";
  expect(s).toBe(code);
  expect((await server.request(user, "GET", `/share/${s}`)).statusCode).toBe(
    200,
  );
  return target.searchParams.get("id") ?? "";
};

// Новичок по ссылке-приглашению — как фронт (metrics-4 M28, metrics-5 M29):
// ссылка из чата без профиля, «Вступить» создаёт профиль «по приглашению»
// и сразу читает игру, потом шторка имени и вступление. stop — где человек
// бросил: «sheet» — шторку имени, «link» — экран вступления.
const newcomer = async (
  code: string,
  id: string,
  name: string,
  { stop, opens = 1 }: { opens?: number; stop?: "link" | "sheet" } = {},
): Promise<null | TestUser> => {
  for (let index = 0; index < opens; index += 1) {
    expect(await fromChat(code)).toBe(id);
  }
  if (stop === "link") return null;
  const created = (
    await server.request(null, "POST", "/users", { via: "santa_invite" })
  ).json() as { me: { id: string }; token: string };
  const user = { id: created.me.id, token: created.token };
  expect((await server.request(user, "GET", `/santa/${id}`)).statusCode).toBe(
    200,
  );
  if (stop === "sheet") return user;
  await server.request(user, "PATCH", "/me", { name });
  expect(
    (await server.request(user, "POST", `/santa/${id}/join`)).statusCode,
  ).toBe(200);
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
    members.push((await newcomer(code, id, name)) as TestUser);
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
  // Первый — «Другое», второй — идея из письма (T32).
  await server.request(openers[0] as TestUser, "POST", `/santa/${id}/bought`, {
    bought: true,
  });
  await server.request(openers[1] as TestUser, "POST", `/santa/${id}/bought`, {
    bought: true,
    ideaProductId: "p_0001",
  });
  return { id, code, owner, members, outsider, shareCode: share.code };
};

describe("отчёт пилота (M03)", () => {
  it("игра офиса: вступили, письма, покупки, сроки, когорта; без id, имён, названия и кода", async () => {
    const game = await office();
    const text = await report({ gameCode: game.code });

    expect(text).toContain("Санта — игра по коду, обмен 25.12.2026");
    // metrics-3 M22: после OR04 все по ссылке — без «из позванных».
    expect(text).toContain(
      "вступили: 6 (организатор и 5 по ссылке); от ссылки до вступления — 2 ч (медиана)",
    );
    expect(text).not.toContain("позван");
    expect(text).toContain(
      "открыли приглашение: с профилем 5, из них не вступили 0; без профиля открыли 5 раз (с повторами; вступившие тоже сначала открывают без профиля)",
    );
    expect(text).toContain(
      "из открывших — новых профилей по приглашению: 5, из них вступили 5 (100%)",
    );
    expect(text).toContain(
      "открыли письмо 5 из 6 (83%); от жеребьёвки до письма — 1 ч (медиана)",
    );
    expect(text).toContain(
      "купили 2 из 6 (33%), из них до обмена 2, из вишлиста подопечного 0",
    );
    expect(text).toContain("купил идею из письма: 1");
    // Снимок при жеребьёвке (M04): вишлист был только у одного.
    expect(text).toMatch(
      /к жеребьёвке: с вишлистом 1 из 6 \(17%\), 3\+ желания в бюджете \d из 6 \(\d+%\)\n/,
    );
    expect(text).toContain("к жеребьёвке без вишлиста: 5");
    // Пятеро вскрыли письмо (M14): число на момент вскрытия.
    expect(text).toMatch(
      /Санта открыл письмо — у подопечного 3\+ в бюджете: \d из 5 \(\d+%\), ничего в бюджете: \d/,
    );
    expect(text).not.toContain("с пустым вишлистом");
    expect(text).toMatch(
      /новых профилей: 7 \(из них 0 — дубли при входе через Telegram\); из оставшихся: по приглашению в Санту 5/,
    );
    expect(text).toContain("удалили профиль: 0");
    expect(text).toContain("пришли: 5");
    // metrics-3 M26: отправить можно после 5 «Хочу» — их собрал один.
    expect(text).toContain("собрали 5 «Хочу» (могли отправить): 1 из 5 (20%)");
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
    expect(internal).toContain("вступили: 6 (организатор и 5 по ссылке)");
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
    expect(text).toContain("вступили: 6 (организатор и 5 по ссылке)");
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
  options: {
    empty?: string[];
    exchangeDate?: string;
    open?: boolean;
    // Организатор тоже пришёл по приглашению (metrics-3 M26).
    ownerVia?: string;
  } = {},
) => {
  const owner = options.ownerVia
    ? await newVia(options.ownerVia, NAMES[0] ?? "")
    : await server.newUser({ name: NAMES[0] });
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

// Офис по настоящему пути новичка (сценарий 1 auto-tasks-metrics-4, M28).
// Организатор открыл свою ссылку. Девять новичков открыли ссылку без
// профиля, создали профиль, вписали имя и вступили (девятый открыл ссылку
// дважды). Двое создали профиль и бросили шторку имени, двое открыли и
// ушли. Двое с давним профилем открыли ссылку с профилем, вступил один.
// family — в тот же период вторая игра «Семья»: четыре новичка, все
// вступили. Боты превью прочли ссылку. После жеребьёвки офиса ссылку
// открыли ещё раз без профиля и с профилем — уже не в счёт.
// Правда: вступили 11, с профилем открыли 13, не вступили 3, без профиля
// 14 открытий, новых профилей по приглашению 11, из них вступили 9.
const officeByLink = async ({ family = false }: { family?: boolean } = {}) => {
  const owner = await server.newUser({ name: "Гульнара" });
  const earlier = [
    await newVia("feed", "Давний 1"),
    await newVia("feed", "Давний 2"),
  ];
  clock.advance(HOUR);
  const created = (
    await server.request(owner, "POST", "/santa", {
      title: TITLE,
      budget: 2000,
      exchangeDate: "2026-12-25",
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
  await fromChat(code, owner);
  await server.request(owner, "GET", `/santa/${id}`);
  // Боты превью читают /s/<код> без JavaScript — не открытие.
  for (const bot of BOTS) await previewTarget(code, bot);
  // Фоновое перечитывание — не открытие.
  await server.app.inject({
    method: "GET",
    url: `/v1/share/${code}`,
    headers: { "x-swipeit-refetch": "1" },
  });
  clock.advance(HOUR);
  const joined: TestUser[] = [];
  for (let index = 1; index <= 9; index += 1) {
    const user = await newcomer(code, id, `Новичок ${index}`, {
      opens: index === 9 ? 2 : 1,
    });
    joined.push(user as TestUser);
  }
  const dropped: TestUser[] = [];
  for (let index = 1; index <= 2; index += 1) {
    const user = await newcomer(code, id, `Бросил ${index}`, { stop: "sheet" });
    dropped.push(user as TestUser);
    await newcomer(code, id, `Ушёл ${index}`, { stop: "link" });
  }
  // Давний профиль: ссылка уже с профилем, потом экран вступления.
  for (const person of earlier) {
    await fromChat(code, person);
    await server.request(person, "GET", `/santa/${id}`);
  }
  const [stayed, left] = earlier as [TestUser, TestUser];
  expect(
    (await server.request(stayed, "POST", `/santa/${id}/join`)).statusCode,
  ).toBe(200);
  // Вступившие перечитывают игру — не открытие.
  for (const person of joined.slice(0, 3)) {
    await server.request(person, "GET", `/santa/${id}`);
  }
  const familyGame = family ? await familyByLink() : null;
  expect(
    (await server.request(owner, "POST", `/santa/${id}/draw`)).statusCode,
  ).toBe(200);
  // После жеребьёвки — не в счёт (M29 п. 3).
  await fromChat(code);
  return {
    id,
    code,
    owner,
    joined,
    dropped,
    stayed,
    left,
    familyGame,
    everyone: [owner, ...earlier, ...joined, ...dropped],
  };
};

// «Семья» в тот же период: свой организатор, четыре новичка, все вступили.
const familyByLink = async () => {
  const owner = await server.newUser({ name: "Мама" });
  const created = (
    await server.request(owner, "POST", "/santa", {
      title: "Семья",
      budget: 3000,
      exchangeDate: "2026-12-31",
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
  for (let index = 1; index <= 4; index += 1) {
    members.push((await newcomer(code, id, `Родня ${index}`)) as TestUser);
  }
  return { id, code, owner, members };
};

const inviteLines = (text: string) =>
  text
    .split("\n")
    .filter(
      (line) =>
        line.includes("открыли приглашение") ||
        line.includes("новых профилей по приглашению") ||
        line.startsWith("  вступили"),
    );

const stepTotal = async (step: string) =>
  (await database.db.select().from(funnelDaily))
    .filter((row) => row.step === step)
    .reduce((sum, row) => sum + row.count, 0);

describe("вступили по ссылке — честный знаменатель (metrics-3 M22, metrics-4 M28)", () => {
  it("офис по настоящему пути новичка: «с профилем 13, не вступили 3», «новых профилей 11, вступили 9 (82%)»; нигде не «позванных»", async () => {
    const game = await officeByLink();
    const text = await report({ gameCode: game.code });
    expect(text).toContain(
      "вступили: 11 (организатор и 10 по ссылке); от ссылки до вступления",
    );
    expect(text).toContain(
      "открыли приглашение: с профилем 13, из них не вступили 3; без профиля открыли 14 раз (с повторами; вступившие тоже сначала открывают без профиля)",
    );
    expect(text).toContain(
      "из открывших — новых профилей по приглашению: 11, из них вступили 9 (82%)",
    );
    expect(text).not.toContain("за период создали профиль");
    expect(text).not.toContain("позван");
    expect(text).not.toContain("ожидаемых");
    // Воронка: раз на человека с профилем, без профиля — каждый раз.
    // Первый шаг не меньше вступивших по ссылке (10).
    expect(await stepTotal("santa_invite_opened")).toBe(13);
    expect(await stepTotal("santa_invite_opened_anon")).toBe(14);
    expect(await stepTotal("santa_joined")).toBe(11);
    for (const secret of [
      game.id,
      game.code,
      ...game.everyone.map((person) => person.id),
      TITLE,
      "Гульнара",
      "Новичок",
      "Бросил",
      "Давний",
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/[a-z0-9]+_[a-z0-9_]+/i);
  });

  it("вторая игра «Семья» в том же периоде — числа офиса те же; в воронке открывших не меньше вступивших по ссылке", async () => {
    const alone = await officeByLink();
    const before = inviteLines(await report({ gameCode: alone.code }));
    expect(before).toHaveLength(3);
    // Та же база, тот же период: «Семья» с четырьмя новичками по ссылке.
    const family = await familyByLink();
    const text = await report({ gameCode: alone.code });
    expect(inviteLines(text)).toEqual(before);
    expect(text).toContain(
      "из открывших — новых профилей по приглашению: 11, из них вступили 9 (82%)",
    );
    // У «Семьи» — свои: четыре новых профиля, все вступили; меньше 5 — без
    // доли.
    const own = await report({ gameCode: family.code });
    expect(own).toContain(
      "открыли приглашение: с профилем 4, из них не вступили 0; без профиля открыли 4 раза",
    );
    expect(own).toContain(
      "из открывших — новых профилей по приглашению: 4, из них вступили 4\n",
    );
    // Воронка за день: открыли 13 + 4, вступили по ссылке 10 + 4.
    const opened = await stepTotal("santa_invite_opened");
    const byLink = (await stepTotal("santa_joined")) - 2;
    expect(opened).toBe(17);
    expect(byLink).toBe(14);
    expect(opened).toBeGreaterThanOrEqual(byLink);
    // Без профиля в воронке — с верным склонением: 14 + 4 = 18 раз; ещё
    // четыре — 22 раза.
    for (let index = 0; index < 4; index += 1) {
      await fromChat(family.code);
    }
    expect(
      formatFunnel(await readFunnel(database.db, 1, clock.now()), 1),
    ).toContain("приглашение в игру открыли без профиля: 22 раза");
    // Новичок «Семьи» потом открыл офисную ссылку — офис уже разыгран, не
    // в счёт (M29 п. 3).
    const cousin = family.members[0] as TestUser;
    clock.advance(HOUR);
    await fromChat(alone.code, cousin);
    await server.request(cousin, "GET", `/santa/${alone.id}`);
    expect(inviteLines(await report({ gameCode: alone.code }))).toEqual(before);
    // И ссылку игры отдела, которая ещё в сборе: там он «с профилем», но не
    // новый профиль отдела — его профиль от «Семьи».
    const dept = await server.newUser({ name: "Отдел" });
    const deptGame = (
      (
        await server.request(dept, "POST", "/santa", {
          title: "Отдел",
          budget: 1000,
          exchangeDate: "2026-12-26",
          participantIds: [],
        })
      ).json() as { game: { id: string } }
    ).game.id;
    const deptCode = (
      (
        await server.request(dept, "POST", "/share-links", {
          kind: "santa",
          targetId: deptGame,
        })
      ).json() as { code: string }
    ).code;
    expect(await fromChat(deptCode, cousin)).toBe(deptGame);
    await server.request(cousin, "GET", `/santa/${deptGame}`);
    const deptOpens = await database.db
      .select()
      .from(santaInviteOpens)
      .where(eq(santaInviteOpens.gameId, deptGame));
    expect(deptOpens.map((row) => row.userId)).toEqual([cousin.id]);
    expect(
      formatFunnel(await readFunnel(database.db, 1, clock.now()), 1),
    ).toContain("приглашение в игру открыли без профиля: 22 раза");
  });

  it("«Семья» в разгар сбора офиса — числа офиса те же, что без неё", async () => {
    const game = await officeByLink({ family: true });
    const text = await report({ gameCode: game.code });
    expect(text).toContain(
      "открыли приглашение: с профилем 13, из них не вступили 3; без профиля открыли 14 раз",
    );
    expect(text).toContain(
      "из открывших — новых профилей по приглашению: 11, из них вступили 9 (82%)",
    );
  });

  it("организатор, участник, фоновое перечитывание, игра после жеребьёвки и свой профиль открытий не добавляют", async () => {
    const owner = await server.newUser({ name: "Айгерим" });
    const created = (
      await server.request(owner, "POST", "/santa", {
        title: TITLE,
        budget: 2000,
        exchangeDate: "2026-12-25",
        participantIds: [],
      })
    ).json() as { game: { id: string } };
    const id = created.game.id;
    const opens = async () =>
      (
        await database.db
          .select()
          .from(santaInviteOpens)
          .where(eq(santaInviteOpens.gameId, id))
      ).length;
    await server.request(owner, "GET", `/santa/${id}`);
    // Участник, вступивший мимо экрана вступления, читает игру.
    const member = await newVia("santa_invite", "Азамат");
    await server.request(member, "POST", `/santa/${id}/join`);
    await server.request(member, "GET", `/santa/${id}`);
    // Фоновое перечитывание у не участника.
    const watcher = await newVia("santa_invite", "Нурай");
    await server.app.inject({
      method: "GET",
      url: `/v1/santa/${id}`,
      headers: {
        authorization: `Bearer ${watcher.token}`,
        "x-swipeit-refetch": "1",
      },
    });
    expect(await opens()).toBe(0);
    expect(await stepTotal("santa_invite_opened")).toBe(0);
    // Свой профиль команды: строка есть, но шаг воронки не растёт, а отчёт
    // без своих её не видит.
    const internal = await newVia("santa_invite", "Свой");
    await database.db
      .update(users)
      .set({ funnelInternal: true })
      .where(eq(users.id, internal.id));
    await server.request(internal, "GET", `/santa/${id}`);
    expect(await opens()).toBe(1);
    expect(await stepTotal("santa_invite_opened")).toBe(0);
    // Не участник читает игру после жеребьёвки — вступить уже нельзя.
    for (const name of ["Бакыт", "Данияр"]) {
      const person = await newVia("santa_invite", name);
      await server.request(person, "POST", `/santa/${id}/join`);
    }
    expect(
      (await server.request(owner, "POST", `/santa/${id}/draw`)).statusCode,
    ).toBe(200);
    const late = await newVia("santa_invite", "Опоздал");
    expect((await server.request(late, "GET", `/santa/${id}`)).statusCode).toBe(
      200,
    );
    expect(await opens()).toBe(1);
    expect(await stepTotal("santa_invite_opened")).toBe(0);
  });

  it("ссылка из чата (M29): боты превью, перечитывание, участник, убранный и опоздавший после жеребьёвки — не открытия", async () => {
    const owner = await server.newUser({ name: "Айгерим" });
    const created = (
      await server.request(owner, "POST", "/santa", {
        title: TITLE,
        budget: 2000,
        exchangeDate: "2026-12-25",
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
    const opens = async () =>
      (
        await database.db
          .select()
          .from(santaInviteOpens)
          .where(eq(santaInviteOpens.gameId, id))
      ).length;
    const shareAs = (headers: Record<string, string>) =>
      server.app.inject({ method: "GET", url: `/v1/share/${code}`, headers });
    // Число у игры — его показывает отчёт пилота (в игре меньше 5 — строки
    // нет, поэтому читаем само число).
    const anonOpens = async () =>
      (
        await database.db
          .select({ count: santaGames.inviteOpensAnon })
          .from(santaGames)
          .where(eq(santaGames.id, id))
      )[0]?.count;

    // Боты превью читают /s/<код> — счёт не меняется. Бот, который всё же
    // выполнил скрипт экрана, — тоже.
    for (const bot of BOTS) {
      await previewTarget(code, bot);
      expect((await shareAs({ "user-agent": bot })).statusCode).toBe(200);
    }
    expect(await stepTotal("santa_invite_opened_anon")).toBe(0);
    // Человек со ссылкой из чата — одно открытие; экран перечитывает — нет.
    expect(await fromChat(code)).toBe(id);
    expect(
      (await shareAs({ "user-agent": PHONE, "x-swipeit-refetch": "1" }))
        .statusCode,
    ).toBe(200);
    expect(await stepTotal("santa_invite_opened_anon")).toBe(1);
    expect(await anonOpens()).toBe(1);

    // Участник и убранный открывают ссылку с профилем — не открытие.
    const member = await newVia("santa_invite", "Азамат");
    await server.request(member, "POST", `/santa/${id}/join`);
    await fromChat(code, member);
    const removed = await newVia("santa_invite", "Нурай");
    await server.request(removed, "POST", `/santa/${id}/join`);
    expect(
      (
        await server.request(
          owner,
          "DELETE",
          `/santa/${id}/members/${removed.id}`,
        )
      ).statusCode,
    ).toBe(200);
    await fromChat(code, removed);
    expect(await opens()).toBe(0);

    // После жеребьёвки — ни с профилем, ни без.
    const third = await newVia("santa_invite", "Бакыт");
    await server.request(third, "POST", `/santa/${id}/join`);
    expect(
      (await server.request(owner, "POST", `/santa/${id}/draw`)).statusCode,
    ).toBe(200);
    const late = await newVia("feed", "Опоздал");
    await fromChat(code, late);
    await server.request(late, "GET", `/santa/${id}`);
    await fromChat(code);
    expect(await opens()).toBe(0);
    expect(await stepTotal("santa_invite_opened")).toBe(0);
    expect(await stepTotal("santa_invite_opened_anon")).toBe(1);
    expect(await anonOpens()).toBe(1);
  });

  it("--expected 16 → «вступили 11 из 16 ожидаемых»; больше ожидаемых — без «> 100%»", async () => {
    const game = await officeByLink();
    expect(await report({ gameCode: game.code, expected: 16 })).toContain(
      "вступили 11 из 16 ожидаемых (69%)",
    );
    const more = await report({ gameCode: game.code, expected: 8 });
    expect(more).toContain("вступили 11 — больше, чем ожидали (8)");
    expect(more).not.toContain("> 100%");
  });

  it("бросивший шторку имени удалил профиль — его открытия больше нет", async () => {
    const game = await officeByLink();
    const gone = game.dropped[1] as TestUser;
    expect((await server.request(gone, "DELETE", "/me")).statusCode).toBe(200);
    expect(
      await database.db
        .select()
        .from(santaInviteOpens)
        .where(eq(santaInviteOpens.userId, gone.id)),
    ).toEqual([]);
    const text = await report({ gameCode: game.code });
    expect(text).toContain(
      "открыли приглашение: с профилем 12, из них не вступили 2",
    );
    expect(text).toContain(
      "из открывших — новых профилей по приглашению: 10, из них вступили 9 (90%)",
    );
  });

  it("без профиля — «1 раз, 4 раза, 12 раз, 22 раза»; меньше 5 новых профилей — без доли", () => {
    const santa = longest.santa;
    if (!santa) throw new Error("нет игры в образце");
    const textOf = (anonOpens: number) =>
      formatPilot({
        ...longest,
        santa: {
          ...santa,
          invite: {
            opened: 6,
            openedJoined: 5,
            anonOpens,
            created: 3,
            createdJoined: 2,
          },
        },
      });
    expect(textOf(1)).toContain("без профиля открыли 1 раз (");
    expect(textOf(4)).toContain("без профиля открыли 4 раза (");
    expect(textOf(12)).toContain("без профиля открыли 12 раз (");
    expect(textOf(22)).toContain("без профиля открыли 22 раза (");
    expect(textOf(1)).toContain(
      "из открывших — новых профилей по приглашению: 3, из них вступили 2\n",
    );
  });

  it("позвали кнопкой друга — «позвали кнопкой 1, из них вступили 1»; в «Сейчас» — то же, без кнопки строки нет", async () => {
    const owner = await server.newUser({ name: "Айгерим" });
    const friend = await newVia("feed", "Азамат");
    await database.db.transaction((tx) =>
      makeFriends(tx, owner.id, friend.id, "plan", { now: () => NOW }),
    );
    const created = (
      await server.request(owner, "POST", "/santa", {
        title: TITLE,
        budget: 2000,
        exchangeDate: "2026-12-25",
        participantIds: [friend.id],
      })
    ).json() as { game: { id: string } };
    const id = created.game.id;
    const catalog = await testCatalog();
    expect(formatLive(await readLive(database.db, catalog, NOW))).toContain(
      "1 участник, позвали кнопкой 1, из них вступили 0, с вишлистом",
    );
    const { code } = (
      await server.request(owner, "POST", "/share-links", {
        kind: "santa",
        targetId: id,
      })
    ).json() as { code: string };
    await server.request(friend, "POST", `/santa/${id}/join`);
    for (const name of ["Нурай", "Бакыт", "Данияр", "Эрмек"]) {
      const member = await newVia("santa_invite", name);
      await server.request(member, "GET", `/share/${code}`);
      await server.request(member, "POST", `/santa/${id}/join`);
    }
    const text = await report({ gameCode: code });
    expect(text).toContain(
      "вступили: 6 (организатор, 4 по ссылке и 1 по кнопке)",
    );
    expect(text).toContain("позвали кнопкой 1, из них вступили 1");
    const live = formatLive(await readLive(database.db, catalog, NOW));
    expect(live).toContain(
      "6 участников, позвали кнопкой 1, из них вступили 1",
    );
    expect(live).not.toContain("позваны и не вступили");
  });
});

// Бот по игре (metrics-3 M24, сценарий 2 auto-tasks-metrics-3): 8 человек,
// шестеро вошли через Telegram, один из них заблокировал бота при отправке.
describe("бот в отчёте пилота (metrics-3 M24)", () => {
  const linkTelegram = (user: TestUser, chatId: string) =>
    database.db.insert(identities).values({
      userId: user.id,
      provider: "telegram",
      subject: `sub-${chatId}`,
      chatId,
    });

  const botGame = async () => {
    const owner = await server.newUser({ name: "Айгерим" });
    const created = (
      await server.request(owner, "POST", "/santa", {
        title: TITLE,
        budget: 2000,
        exchangeDate: "2026-12-25",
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
    const everyone = [owner];
    for (const name of NAMES.slice(1).concat(["Улан", "Чолпон"])) {
      const member = await newVia("santa_invite", name);
      await server.request(member, "POST", `/santa/${id}/join`);
      everyone.push(member);
    }
    for (const [index, user] of everyone.slice(0, 6).entries()) {
      await linkTelegram(user, `chat-${index + 1}`);
    }
    expect(
      (await server.request(owner, "POST", `/santa/${id}/draw`)).statusCode,
    ).toBe(200);
    // Как после sender.ts: пятеро получили, шестой заблокировал бота.
    const queued = await database.db
      .select()
      .from(notifications)
      .where(eq(notifications.refId, id));
    expect(queued).toHaveLength(6);
    const blocked = everyone[5] as TestUser;
    for (const row of queued) {
      await database.db
        .update(notifications)
        .set(
          row.userId === blocked.id
            ? { nextAt: null, error: "blocked" }
            : { sentAt: new Date(clock.now()), nextAt: null },
        )
        .where(eq(notifications.id, row.id));
    }
    await database.db
      .update(identities)
      .set({ botBlockedAt: new Date(clock.now()) })
      .where(eq(identities.userId, blocked.id));
    return { id, code, everyone };
  };

  it("8 участников, 6 с Telegram, 1 заблокировал → «могут получать 5 из 8», «дошло 5, не дошло 1»", async () => {
    const game = await botGame();
    const text = await report({ gameCode: game.code });
    expect(text).toContain(
      "бот: могут получать 5 из 8 участников (вошли через Telegram, не выключили и не заблокировали бота)",
    );
    expect(text).toContain(
      "бот, жеребьёвка прошла — дошло 5, не дошло 1 (заблокировали бота 1)",
    );
    expect(text).not.toContain("бот выключен");
    expect(text).not.toContain("chat-");
  });

  it("токена в окружении нет (CLI с ноутбука) — те же цифры из базы и пометка", async () => {
    const game = await botGame();
    const withToken = await report({ gameCode: game.code, botEnabled: true });
    const without = await report({ gameCode: game.code, botEnabled: false });
    expect(without).toContain(
      "в этом окружении токена бота нет — показаны сообщения из базы",
    );
    expect(without).not.toContain("бот выключен");
    const botOf = (text: string) =>
      text.split("\n").filter((line) => line.startsWith("  бот"));
    expect(botOf(without)).toEqual(botOf(withToken));
  });
});

describe("заходили после обмена — одна группа, один источник (metrics-3 M26)", () => {
  it("все шестеро пришли по ссылке: строка игры и строка когорты — одно число; сессия без захода не в счёт", async () => {
    // NOW — 28.11; обмен 01.12.
    const game = await fullGame({
      exchangeDate: "2026-12-01",
      open: false,
      ownerVia: "santa_invite",
    });
    const [first, second, third] = game.members as [
      TestUser,
      TestUser,
      TestUser,
    ];
    clock.advance(5 * DAY);
    for (const person of [first, second]) {
      await server.request(person, "GET", "/me");
    }
    // Сессия третьего «жива» после обмена, но в продукт он не заходил.
    await database.db
      .update(sessions)
      .set({ lastUsedAt: new Date(clock.now()) })
      .where(eq(sessions.userId, third.id));
    const text = await report({ gameCode: game.code });
    expect(text).toContain(
      "участники игры, заходившие после обмена: 2 из 6 (33%)",
    );
    expect(text).toContain(
      "заходили после обмена (пришедшие по ссылке, и не вступившие тоже): 2 из 6 (33%)",
    );
    expect(text).toContain("собрали 5 «Хочу» (могли отправить): 0 из 6 (0%)");
  });
});

describe("люди: одно «новых профилей», честное «удалили» (metrics-2 M19)", () => {
  it("профиль без ссылок удалён → «удалили профиль: 1», «новых профилей» не уменьшилось", async () => {
    await newVia("feed", "Айгерим");
    const gone = await newVia("feed", "Азамат");
    expect(await report()).toContain(
      "новых профилей: 2 (из них 0 — дубли при входе через Telegram); из оставшихся: из ленты 2",
    );
    expect((await server.request(gone, "DELETE", "/me")).statusCode).toBe(200);
    // На профиль ничего не ссылалось — строки больше нет.
    expect(
      await database.db.select().from(users).where(eq(users.id, gone.id)),
    ).toEqual([]);
    const text = await report();
    expect(text).toContain(
      "новых профилей: 2 (из них 0 — дубли при входе через Telegram); из оставшихся: из ленты 1",
    );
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
    joined: 9999,
    ownerJoined: true,
    button: { invited: 9999, joined: 9999 },
    invite: {
      opened: 9999,
      openedJoined: 999,
      anonOpens: 9999,
      created: 9999,
      createdJoined: 9999,
    },
    joinHours: 9999,
    opened: 9999,
    openHours: 0.2,
    bought: 9999,
    boughtBeforeExchange: 9999,
    boughtFromWishlist: 9999,
    boughtIdea: 9999,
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
    // Все виды сообщений, у каждого — все причины (metrics-3 M24).
    bot: {
      reachable: 9999,
      kinds: [
        "santa_drawn",
        "santa_new_letter",
        "santa_draw_failed",
        "santa_draw_tomorrow",
        "santa_exchange_soon",
        "plan_results",
      ].map((kind) => ({
        kind,
        sent: 9999,
        waiting: 9999,
        failed: 9999,
        reasons: [
          "blocked",
          "no_chat",
          "no_identity",
          "disabled",
          "network",
          "sender",
          "http_500",
          "http_429",
          "unknown",
        ].map((reason) => ({ reason, count: 999 })),
      })),
    },
  },
  expected: 9999,
  cohort: {
    size: 9999,
    unlocked: 9999,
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
      "новых профилей: 9999 (из них 9999 — дубли при входе через Telegram)",
    );
    expect(text).toContain("купил идею из письма: 9999");
    expect(text).toContain(
      "вернулись на другой день и позже: 9999, через неделю и позже: 9999",
    );
  });

  it("маленькая игра и маленькая когорта — «мало данных», без долей", () => {
    const santa = longest.santa;
    if (!santa) throw new Error("нет игры в образце");
    const text = formatPilot({
      ...longest,
      santa: { ...santa, joined: 3, opened: 1, bought: 1 },
      cohort: {
        size: 4,
        unlocked: 2,
        shared: 1,
        outsiders: 0,
        plans: 0,
        returned: 1,
      },
      goals: { companies: 0, steps: { first_swipe_feed: 2 } },
    });
    expect(text).toContain("в игре 3 чел. — меньше 5, мало данных");
    expect(text).not.toContain("купили 1 из 3");
    expect(text).toContain("пришли 4 чел. — меньше 5, мало данных");
    // metrics-3 M26: «могли отправить» — тоже только от 5 человек.
    expect(text).not.toContain("могли отправить");
    expect(text).toContain(
      "первый свайп за 10 секунд: мало данных (2 чел. из ленты)",
    );
  });

  it("бот выключен и сообщений в базе нет — так и написано", () => {
    const santa = longest.santa;
    if (!santa) throw new Error("нет игры в образце");
    const text = formatPilot({
      ...longest,
      botEnabled: false,
      santa: { ...santa, bot: { reachable: 0, kinds: [] } },
    });
    expect(text).toContain("бот выключен: сообщения только в журнале");
    expect(text).toContain("бот: могут получать 0 из 9999 участников");
  });

  // metrics-3 M24: CLI с ноутбука без TELEGRAM_BOT_TOKEN — цифры из базы.
  it("токена в окружении нет, а сообщения в базе есть — цифры и пометка", () => {
    const santa = longest.santa;
    if (!santa) throw new Error("нет игры в образце");
    const text = formatPilot({
      ...longest,
      botEnabled: false,
      santa: {
        ...santa,
        bot: {
          reachable: 5,
          kinds: [
            {
              kind: "santa_drawn",
              sent: 5,
              waiting: 0,
              failed: 1,
              reasons: [{ reason: "blocked", count: 1 }],
            },
          ],
        },
      },
    });
    expect(text).not.toContain("бот выключен");
    expect(text).toContain(
      "в этом окружении токена бота нет — показаны сообщения из базы",
    );
    expect(text).toContain(
      "бот, жеребьёвка прошла — дошло 5, не дошло 1 (заблокировали бота 1)",
    );
  });

  it("никто не вскрыл письмо с записанным числом — не «0 из 0» (metrics-3 M27)", () => {
    const santa = longest.santa;
    if (!santa) throw new Error("нет игры в образце");
    const text = formatPilot({
      ...longest,
      santa: { ...santa, atOpen: { opened: 0, enough: 0, none: 0 } },
    });
    expect(text).toContain(
      "Санта открыл письмо — у подопечного 3+ в бюджете: писем с этим числом ещё нет",
    );
    expect(text).not.toContain("0 из 0");
  });

  it("«вышли из Telegram» вместо «другое» (metrics-3 M24)", () => {
    const text = formatPilot(longest);
    expect(text).toContain("вышли из Telegram 5994");
    const botLines = text.split("\n").filter((line) => line.includes("бот"));
    expect(botLines.join("\n")).not.toContain("другое");
  });
});
