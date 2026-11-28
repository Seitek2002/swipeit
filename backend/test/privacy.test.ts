import type { AddressInfo } from "node:net";

import type { FriendSummary } from "@swipeit/core/api/users/types";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";

import { santaGames, santaMembers } from "../src/db/schema";
import { makeFriends } from "../src/domains/friends/handlers";
import { NOW, testCatalog } from "./contract/client";
import { createTestDb, resetDb } from "./db";
import { createTestServer, type TestUser } from "./server";

// Обязательные тесты приватности (BACKEND.md §4.6). B05 — пункты 3–5;
// остальные добавят B07–B12.
const database = createTestDb();
afterAll(() => database.close());

let server: Awaited<ReturnType<typeof createTestServer>>;
beforeEach(async () => {
  await resetDb(database);
  server = await createTestServer(database);
});
afterEach(() => server.close());

const clock = { now: () => NOW };
const befriend = (a: string, b: string) =>
  database.db.transaction((tx) => makeFriends(tx, a, b, "plan", clock));

// Личное у человека: день рождения, своя дата, скрытое напоминание, «Не моё»,
// подсказка.
const withSecrets = async () => {
  const owner = await server.newUser({
    name: "Айпери",
    birthday: "12-10",
    mutedInterests: ["gadgets"],
  });
  await server.request(owner, "POST", "/me/dates", {
    date: "12-01",
    label: "Секрет",
  });
  await server.request(owner, "POST", "/me/hints", { id: "deck_guide" });
  await server.request(
    owner,
    "POST",
    `/me/reminders/${encodeURIComponent("birthday:2026")}/dismiss`,
  );
  return owner;
};

const PRIVATE_FIELDS = [
  "taste",
  "mutedInterests",
  "seenHints",
  "dismissedReminders",
  "interests",
  "audience",
];

describe("§4.6 п. 3 — значимые даты и напоминания только владельцу", () => {
  it("друг не видит чужие даты и напоминания ни одним маршрутом", async () => {
    const owner = await withSecrets();
    const friend = await server.newUser({ name: "Бакыт" });
    await befriend(owner.id, friend.id);
    const own = await server.request(owner, "GET", "/me/dates");
    expect(own.json()).toHaveLength(1);
    expect((await server.request(friend, "GET", "/me/dates")).json()).toEqual(
      [],
    );
    expect(
      (await server.request(friend, "GET", "/me/reminders")).json(),
    ).toEqual([]);
    const seen = await server.request(friend, "GET", `/users/${owner.id}`);
    expect(seen.body).not.toContain("Секрет");
    expect(seen.body).not.toContain("12-01");
    // Обходит все маршруты — под нагрузкой полного прогона дольше 5 с.
  }, 60_000);
});

describe("§4.6 п. 4 — вкус, «Не моё», подсказки, скрытые напоминания только себе", () => {
  it("другу и в списке друзей — только имя, фон и день рождения", async () => {
    const owner = await withSecrets();
    const friend = await server.newUser({ name: "Бакыт" });
    await befriend(owner.id, friend.id);

    const seen = (
      await server.request(friend, "GET", `/users/${owner.id}`)
    ).json();
    expect(seen).toEqual({
      id: owner.id,
      name: "Айпери",
      avatarColor: expect.any(String),
      birthday: "12-10",
    });
    const [summary] = (
      await server.request(friend, "GET", "/friends")
    ).json() as FriendSummary[];
    expect(summary).toEqual({ user: seen, daysToBirthday: 12 });
    for (const field of PRIVATE_FIELDS) {
      expect(seen).not.toHaveProperty(field);
      expect(summary?.user).not.toHaveProperty(field);
    }

    const self = (
      await server.request(owner, "GET", `/users/${owner.id}`)
    ).json();
    expect(self).toMatchObject({
      dismissedReminders: ["birthday:2026"],
      mutedInterests: ["gadgets"],
      seenHints: ["deck_guide"],
    });
  });
});

describe("§4.6 п. 5 — чужой профиль по id только друзьям", () => {
  it("незнакомцу — 404, как несуществующий; другу — с днём рождения", async () => {
    const owner = await withSecrets();
    const stranger = await server.newUser({ name: "Чужой" });
    const response = await server.request(
      stranger,
      "GET",
      `/users/${owner.id}`,
    );
    expect(response.statusCode).toBe(404);
    const missing = await server.request(stranger, "GET", "/users/u_nope");
    expect(missing.statusCode).toBe(404);
    expect(response.json().message).toBe(missing.json().message);
    expect(response.body).not.toContain("Айпери");

    await befriend(owner.id, stranger.id);
    const friend = await server.request(stranger, "GET", `/users/${owner.id}`);
    expect(friend.statusCode).toBe(200);
    expect(friend.json()).toMatchObject({ birthday: "12-10" });
  });

  it("соучастнику Санты — без дня рождения; без входа — 401", async () => {
    const owner = await withSecrets();
    const colleague = await server.newUser({ name: "Коллега" });
    await database.db.insert(santaGames).values({
      id: "sg_test",
      title: "Офис",
      ownerId: owner.id,
      budget: 1000,
      exchangeDate: "2026-12-25",
    });
    await database.db.insert(santaMembers).values([
      { gameId: "sg_test", userId: owner.id, state: "joined" },
      { gameId: "sg_test", userId: colleague.id, state: "joined" },
    ]);
    const seen = await server.request(colleague, "GET", `/users/${owner.id}`);
    expect(seen.json()).toEqual({
      id: owner.id,
      name: "Айпери",
      avatarColor: expect.any(String),
    });
    // Соучастник — не друг: в списке друзей его нет.
    expect((await server.request(colleague, "GET", "/friends")).json()).toEqual(
      [],
    );
    const anonymous = await server.request(null, "GET", `/users/${owner.id}`);
    expect(anonymous.statusCode).toBe(401);
  });
});

describe("друзья (§4.3)", () => {
  it("дружба в обе стороны, повтор не дублирует; безымянных в списке нет; ближайшие дни рождения сверху", async () => {
    const me = await server.newUser({ name: "Я" });
    const late = await server.newUser({ name: "Бакыт", birthday: "05-01" });
    const soon = await server.newUser({ name: "Айгуль", birthday: "12-01" });
    const noDate = await server.newUser({ name: "Азамат" });
    const nameless = await server.newUser();
    for (const friend of [late, soon, noDate, nameless]) {
      await befriend(me.id, friend.id);
    }
    expect(await befriend(soon.id, me.id)).toBe(false);
    const list = (
      await server.request(me, "GET", "/friends")
    ).json() as FriendSummary[];
    expect(list.map((entry) => entry.user.name)).toEqual([
      "Айгуль",
      "Бакыт",
      "Азамат",
    ]);
    expect(list[0]?.daysToBirthday).toBe(3);
    const back = (
      await server.request(soon, "GET", "/friends")
    ).json() as FriendSummary[];
    expect(back.map((entry) => entry.user.id)).toEqual([me.id]);
  });
});

// Подключиться к /v1/ws и дождаться ready; raw — всё, что пришло после.
const connect = (base: string, user: TestUser) =>
  new Promise<{ close: () => void; raw: string[] }>((resolve, reject) => {
    const socket = new WebSocket(`ws://${base}/v1/ws`);
    const client = { raw: [] as string[], close: () => socket.close() };
    socket.on("open", () =>
      socket.send(JSON.stringify({ type: "hello", token: user.token })),
    );
    socket.on("message", (data) => {
      const text = String(data);
      if ((JSON.parse(text) as { type: string }).type === "ready") {
        resolve(client);
        return;
      }
      client.raw.push(text);
    });
    socket.on("error", reject);
  });

describe("ссылка одного вишлиста не выдаёт другие (spec-multi-wishlists §3.5, L06)", () => {
  // Дана: «Общий» с 5 «Хочу», «Тайный список» (его она не отправляет) со
  // своим желанием и товаром и «День рождения», который она отправляет.
  const SECRET_LIST = "Тайный список";
  const SECRET_WISH = "Секретный подарок";
  const setup = async () => {
    const { products } = await testCatalog();
    const owner = await server.newUser({ name: "Дана" });
    const like = (productId: string | undefined, wishlistId?: string) =>
      server.request(owner, "POST", "/swipes", {
        productId,
        decision: "like",
        context: { kind: "self" },
        ...(wishlistId ? { wishlistId } : {}),
      });
    for (const product of products.slice(0, 5)) await like(product.id);
    const secret = (
      await server.request(owner, "POST", "/wishlists", { name: SECRET_LIST })
    ).json() as { id: string };
    const secretWish = (
      await server.request(owner, "POST", "/wishlist/items", {
        title: SECRET_WISH,
        wishlistId: secret.id,
      })
    ).json() as { id: string };
    const secretProduct = products[7]?.id ?? "";
    await like(secretProduct, secret.id);
    const birthday = (
      await server.request(owner, "POST", "/wishlists", {
        name: "День рождения",
      })
    ).json() as { id: string };
    await like(products[6]?.id, birthday.id);
    const { code } = (
      await server.request(owner, "POST", "/wishlist/share", {
        wishlistId: birthday.id,
      })
    ).json() as { code: string };
    // Друг бронирует секретное: его брони по ключу тоже не должны уйти.
    const friend = await server.newUser({ name: "Нурай" });
    await befriend(owner.id, friend.id);
    for (const itemKey of [`custom:${secretWish.id}`, secretProduct]) {
      await server.request(friend, "POST", "/reservations", {
        ownerId: owner.id,
        itemKey,
      });
    }
    const secrets = [
      SECRET_LIST,
      SECRET_WISH,
      secret.id,
      secretWish.id,
      secretProduct,
    ];
    return { owner, code, friend, secret, secretWish, secretProduct, secrets };
  };

  it("HTTP: гость по ссылке «День рождения» не видит названия, желаний и броней «Тайного списка» ни одним маршрутом", async () => {
    const { owner, code, secretWish, secretProduct, secrets } = await setup();
    // Гость без имени — не друг владельцу: доступ только по коду.
    const guest = await server.newUser();
    const byCode = `/reservations?ownerId=${owner.id}&share=${code}`;
    const answers = [
      await server.request(guest, "GET", `/share/${code}`),
      await server.request(guest, "GET", byCode),
      await server.request(null, "GET", byCode),
    ];
    // Бронь чужого ключа по коду — как будто желания нет.
    for (const itemKey of [`custom:${secretWish.id}`, secretProduct]) {
      const reserve = await server.request(guest, "POST", "/reservations", {
        ownerId: owner.id,
        itemKey,
        name: "Гость",
        share: code,
      });
      expect(reserve.statusCode).toBe(404);
      expect(reserve.json().message).toBe("Такого желания нет");
      answers.push(reserve);
    }
    answers.push(
      await server.request(guest, "GET", "/me/opened-wishlists"),
      await server.request(guest, "GET", "/me/reservations"),
      await server.request(guest, "GET", `/users/${owner.id}/wishlists`),
      await server.request(guest, "GET", `/users/${owner.id}/wishlist`),
      await server.request(guest, "GET", "/friends"),
      await server.app.inject({ method: "GET", url: `/s/${code}` }),
    );
    for (const answer of answers) {
      for (const secret of secrets) expect(answer.body).not.toContain(secret);
    }
    // Гостю — его вишлист: название и одно желание; броней в нём нет.
    const opened = answers[0]?.json() as {
      wishlist: { items: unknown[]; list: { name: string } };
    };
    expect(opened.wishlist.list.name).toBe("День рождения");
    expect(opened.wishlist.items).toHaveLength(1);
    expect(answers[1]?.json()).toEqual({ role: "guest", items: [] });
  }, 60_000);

  it("WebSocket: правки и брони «Тайного списка» не приходят гостю ссылки «День рождения»", async () => {
    const { owner, code, friend, secret, secrets } = await setup();
    const guest = await server.newUser();
    await server.request(guest, "GET", `/share/${code}`);
    await server.app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = server.app.server.address() as AddressInfo;
    const guestWs = await connect(`127.0.0.1:${port}`, guest);
    const ownerWs = await connect(`127.0.0.1:${port}`, owner);

    // Владелец правит «Тайный список», друг снимает свои брони.
    await server.request(owner, "POST", "/wishlist/items", {
      title: "Ещё секрет",
      wishlistId: secret.id,
    });
    await server.request(owner, "PATCH", `/wishlists/${secret.id}`, {
      name: "Совсем тайный",
    });
    const mine = (
      await server.request(friend, "GET", "/me/reservations")
    ).json() as Array<{ id: string }>;
    for (const reservation of mine) {
      await server.request(friend, "DELETE", `/reservations/${reservation.id}`);
    }
    // События доставляются после ответа — даём им дойти.
    await new Promise((done) => setTimeout(done, 200));
    // Владельцу события приходят — значит, хаб работает.
    expect(ownerWs.raw.length).toBeGreaterThan(0);
    for (const text of guestWs.raw) {
      for (const value of [...secrets, "Ещё секрет", "Совсем тайный"]) {
        expect(text).not.toContain(value);
      }
    }
    expect(guestWs.raw).toEqual([]);
    guestWs.close();
    ownerWs.close();
  }, 60_000);

  it("«Я дарю»: гость ссылки «День рождения» видит у брони только её вишлист — копия и перенос в «Тайный список» его не выдают", async () => {
    const { owner, code, secret, secrets } = await setup();
    const { lists } = (
      await server.request(owner, "GET", "/wishlists")
    ).json() as {
      lists: Array<{ id: string; name: string }>;
    };
    const birthday = lists.find((list) => list.name === "День рождения");
    const { items } = (
      await server.request(owner, "GET", `/wishlist?list=${birthday?.id}`)
    ).json() as {
      items: Array<{ id: string; source: { productId?: string } }>;
    };
    const gift = items[0];
    const itemKey = gift?.source.productId ?? "";
    // Гость без имени — не друг: имя вписывает в форме брони.
    const guest = await server.newUser();
    await server.request(guest, "GET", `/share/${code}`);
    await server.request(guest, "POST", "/reservations", {
      ownerId: owner.id,
      itemKey,
      name: "Гость",
      share: code,
    });
    const mine = async () => {
      const answer = await server.request(guest, "GET", "/me/reservations");
      for (const value of secrets) expect(answer.body).not.toContain(value);
      return answer.json() as Array<Record<string, unknown>>;
    };

    // Копия того же подарка в «Тайном списке» — строка всё равно из «Дня
    // рождения».
    await server.request(owner, "POST", `/wishlist/items/${gift?.id}/copy`, {
      wishlistId: secret.id,
    });
    expect(await mine()).toEqual([
      expect.objectContaining({
        itemKey,
        byLink: true,
        wishlistId: birthday?.id,
        listName: "День рождения",
      }),
    ]);

    // Подарок ушёл из «Дня рождения» совсем — вишлиста у строки нет.
    await server.request(owner, "POST", `/wishlist/items/${gift?.id}/move`, {
      wishlistId: secret.id,
    });
    const [row] = await mine();
    expect(row).toMatchObject({ itemKey, byLink: true });
    for (const field of ["wishlistId", "listName", "wishlistUrl"]) {
      expect(row).not.toHaveProperty(field);
    }
  }, 60_000);
});
