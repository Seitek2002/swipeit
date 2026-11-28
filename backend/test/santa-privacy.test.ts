import type { SantaSummary, SantaView } from "@swipeit/core/api/santa/types";
import type { Wishlist } from "@swipeit/core/api/wishlist/types";
import { createSeededRandom } from "@swipeit/core/logic/random";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "../src/app";
import { testConfig } from "./config";
import { santaAssignments, santaGames, santaMembers } from "../src/db/schema";
import { makeFriends } from "../src/domains/friends/handlers";
import { NOW, testCatalog } from "./contract/client";
import { createTestDb, resetDb } from "./db";

// Тайный Санта на сервере (BACKEND.md B11): приватность пар (§4.6, п. 2) в
// игре на 30 человек (сверка с santa_assignments в базе), после «Передать
// роль организатора» (S04) и гонка вступлений.
// Гонка «Провести жеребьёвку» — в test/contract/santa.test.ts. Выбранный
// вишлист в игре (spec-multi-wishlists §2.9, L07): название и id — только
// самому участнику; снимок жеребьёвки (M04) — по выбранному.
const database = createTestDb();
afterAll(() => database.close());

let app: ReturnType<typeof buildApp>;
beforeEach(async () => {
  await resetDb(database);
  app = buildApp({
    config: testConfig(),
    db: database,
    catalog: await testCatalog(),
    clock: { now: () => NOW },
    random: createSeededRandom("santa-privacy"),
  });
});
afterEach(() => app.close());

type Person = { id: string; token: string };

type Method = "DELETE" | "GET" | "PATCH" | "POST";

const send = (person: Person, method: Method, url: string, body?: object) =>
  app.inject({
    method,
    url: `/v1${url}`,
    ...(body ? { payload: body } : {}),
    headers: { authorization: `Bearer ${person.token}` },
  });

const ok = async <T>(
  person: Person,
  method: Method,
  url: string,
  body?: object,
) => {
  const response = await send(person, method, url, body);
  if (response.statusCode !== 200) {
    throw new Error(
      `${method} ${url}: ${response.statusCode} ${response.body}`,
    );
  }
  return response.json() as T;
};

const person = async (name: string): Promise<Person> => {
  const response = await app.inject({ method: "POST", url: "/v1/users" });
  const { me, token } = response.json() as {
    me: { id: string };
    token: string;
  };
  const created = { id: me.id, token };
  await ok(created, "PATCH", "/me", { name });
  return created;
};

// Игра, где все вступили: организатор и n − 1 друзей.
const fullGame = async (size: number) => {
  const owner = await person("Организатор");
  const friends: Person[] = [];
  for (let index = 1; index < size; index += 1) {
    const friend = await person(`Участник ${index}`);
    await database.db.transaction((tx) =>
      makeFriends(tx, owner.id, friend.id, "santa", { now: () => NOW }),
    );
    friends.push(friend);
  }
  const created = await ok<SantaView>(owner, "POST", "/santa", {
    title: "Офис",
    budget: 2000,
    exchangeDate: "2026-12-25",
    participantIds: friends.map((friend) => friend.id),
  });
  for (const friend of friends) {
    await ok(friend, "POST", `/santa/${created.game.id}/join`);
  }
  return { owner, everyone: [owner, ...friends], gameId: created.game.id };
};

// Ни одно поле ответа не называет пары и тех, кто вскрыл или купил.
const FORBIDDEN_KEYS = [
  "assignments",
  "openedIds",
  "boughtIds",
  "santaId",
  "wardId",
];
const expectNoPairs = (body: unknown) => {
  const text = JSON.stringify(body);
  for (const key of FORBIDDEN_KEYS) expect(text).not.toContain(`"${key}"`);
};

describe("Тайный Санта на сервере", () => {
  it("§4.6 п. 2: в игре на 30 человек каждый во всех ответах видит только своего подопечного", async () => {
    const { owner, everyone, gameId } = await fullGame(30);
    const drawn = await ok<SantaView>(owner, "POST", `/santa/${gameId}/draw`);
    expectNoPairs(drawn);

    const pairs = new Map(
      (
        await database.db
          .select()
          .from(santaAssignments)
          .where(eq(santaAssignments.gameId, gameId))
      ).map((row) => [row.santaId, row.wardId]),
    );
    expect(pairs.size).toBe(30);
    expect(new Set(pairs.values()).size).toBe(30);

    for (const member of everyone) {
      const own = pairs.get(member.id);
      // До вскрытия: конверт ready, в списке подопечного ещё нет.
      const before = await ok<SantaSummary[]>(member, "GET", "/santa");
      expectNoPairs(before);
      expect(before[0]?.me?.envelope).toBe("ready");
      expect(before[0]?.me?.ward).toBeNull();

      const responses: SantaView[] = [
        await ok(member, "GET", `/santa/${gameId}`),
        await ok(member, "POST", `/santa/${gameId}/open`),
        await ok(member, "POST", `/santa/${gameId}/open`),
        await ok(member, "POST", `/santa/${gameId}/bought`, { bought: true }),
        await ok(member, "POST", `/santa/${gameId}/bought`, { bought: false }),
        await ok(member, "POST", `/santa/${gameId}/join`),
      ];
      for (const view of responses) {
        expectNoPairs(view);
        expect(view.me?.ward?.id).toBe(own);
      }
      const after = await ok<SantaSummary[]>(member, "GET", "/santa");
      expectNoPairs(after);
      expect(after[0]?.me?.ward?.id).toBe(own);

      // Правка после жеребьёвки — ошибка без пар в тексте.
      const patch = await send(member, "PATCH", `/santa/${gameId}`, {
        title: "Другое",
      });
      expect(patch.statusCode).toBeGreaterThanOrEqual(400);
      expectNoPairs(patch.json());
    }

    // Чужой человек видит игру без своего «я» и без пар.
    const stranger = await person("Чужой");
    const outside = await ok<SantaView>(stranger, "GET", `/santa/${gameId}`);
    expectNoPairs(outside);
    expect(outside.me).toBeNull();
    expect(outside.role).toBe("guest");
    expect(outside.openedCount).toBe(30);
  }, 180_000);

  it("S04: после «Передать роль» у нового организатора во всех ответах — только свой подопечный", async () => {
    const { owner, everyone, gameId } = await fullGame(8);
    await ok(owner, "POST", `/santa/${gameId}/draw`);
    const pairs = new Map(
      (
        await database.db
          .select()
          .from(santaAssignments)
          .where(eq(santaAssignments.gameId, gameId))
      ).map((row) => [row.santaId, row.wardId]),
    );
    const heir = everyone[3] as Person;
    const own = pairs.get(heir.id);
    // Только свой подопечный: в ответе не больше одного «ward», и это он.
    const expectOnlyOwn = (view: SantaSummary | SantaView, wardId?: string) => {
      expectNoPairs(view);
      const text = JSON.stringify(view);
      expect(text.split('"ward"').length - 1).toBeLessThanOrEqual(1);
      expect(text.split('"overBudgetCount"').length - 1).toBeLessThanOrEqual(1);
      if (view.me?.ward) expect(view.me.ward.id).toBe(wardId);
    };

    const handed = await ok<SantaView>(
      owner,
      "POST",
      `/santa/${gameId}/owner`,
      {
        userId: heir.id,
      },
    );
    expect(handed.role).toBe("participant");
    expectOnlyOwn(handed, pairs.get(owner.id));

    // Кого убрать: не Санта наследника и не его подопечный — его письмо
    // остаётся прежним.
    const leaver = everyone.find(
      (member) =>
        member !== heir &&
        member.id !== own &&
        pairs.get(member.id) !== heir.id,
    ) as Person;
    const responses: Array<SantaSummary | SantaView> = [
      await ok(heir, "GET", `/santa/${gameId}`),
      ...(await ok<SantaSummary[]>(heir, "GET", "/santa")),
      await ok(heir, "POST", `/santa/${gameId}/open`),
      ...(await ok<SantaSummary[]>(heir, "GET", "/santa")),
      await ok(heir, "POST", `/santa/${gameId}/bought`, { bought: true }),
      await ok(heir, "PATCH", `/santa/${gameId}`, {
        exchangeDate: "2026-12-27",
      }),
      await ok(heir, "DELETE", `/santa/${gameId}/members/${leaver.id}`),
      await ok(heir, "GET", `/santa/${gameId}`),
    ];
    for (const view of responses) {
      expect(view.role).toBe("owner");
      expectOnlyOwn(view, own);
    }
    // Ошибка организатора — тоже без пар.
    const locked = await send(heir, "PATCH", `/santa/${gameId}`, {
      budget: 5000,
    });
    expect(locked.statusCode).toBe(409);
    expectNoPairs(locked.json());
  }, 120_000);

  it("трое одновременно вступают в игру на 28 → двое вошли, третий CONFLICT (предел 30 под блокировкой)", async () => {
    const { gameId } = await fullGame(28);
    const late = await Promise.all(
      [1, 2, 3].map((index) => person(`Опоздавший ${index}`)),
    );
    const results = await Promise.all(
      late.map((member) => send(member, "POST", `/santa/${gameId}/join`)),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 409]);
  }, 120_000);

  it("L07: выбранный вишлист — в santa_members.wishlist_id; название и id не уходят другим участникам и организатору", async () => {
    const { owner, everyone, gameId } = await fullGame(4);
    // Каждый, кроме организатора, выбирает свой вишлист с особым названием
    // после вступления, потом меняет его ещё раз после жеребьёвки.
    const chosen = new Map<string, Wishlist[]>();
    for (const [index, member] of everyone.entries()) {
      const lists: Wishlist[] = [];
      for (const round of [1, 2]) {
        lists.push(
          await ok<Wishlist>(member, "POST", "/wishlists", {
            name: `Секрет ${index}-${round}`,
          }),
        );
      }
      // Название желания — без названия вишлиста: письмо его показывает.
      for (const [round, list] of lists.entries()) {
        await ok(member, "POST", "/wishlist/items", {
          title: `Подарок ${index}-${round + 1}`,
          priceMin: 500,
          wishlistId: list.id,
        });
      }
      chosen.set(member.id, lists);
      const view = await ok<SantaView>(
        member,
        "POST",
        `/santa/${gameId}/wishlist`,
        { wishlistId: lists[0]?.id },
      );
      expect(view.me?.wishlist?.id).toBe(lists[0]?.id);
    }
    const stored = await database.db
      .select({
        userId: santaMembers.userId,
        wishlistId: santaMembers.wishlistId,
      })
      .from(santaMembers)
      .where(eq(santaMembers.gameId, gameId));
    expect(
      Object.fromEntries(stored.map((row) => [row.userId, row.wishlistId])),
    ).toEqual(
      Object.fromEntries(
        everyone.map((member) => [member.id, chosen.get(member.id)?.[0]?.id]),
      ),
    );

    // Чужие названия и id вишлистов: ни в одном ответе, кроме своего «me».
    const expectOnlyOwnList = (member: Person, body: unknown) => {
      const text = JSON.stringify(body);
      for (const other of everyone) {
        if (other === member) continue;
        for (const list of chosen.get(other.id) ?? []) {
          expect(text).not.toContain(list.name);
          expect(text).not.toContain(list.id);
        }
      }
      expect(text).not.toContain("memberWishlists");
      expect(text).not.toContain("wishlistId");
    };
    const drawn = await ok<SantaView>(owner, "POST", `/santa/${gameId}/draw`);
    expectOnlyOwnList(owner, drawn);
    for (const member of everyone) {
      const [, second] = chosen.get(member.id) ?? [];
      const responses: Array<SantaSummary | SantaView> = [
        await ok(member, "GET", `/santa/${gameId}`),
        ...(await ok<SantaSummary[]>(member, "GET", "/santa")),
        await ok(member, "POST", `/santa/${gameId}/open`),
        await ok(member, "POST", `/santa/${gameId}/wishlist`, {
          wishlistId: second?.id,
        }),
        await ok(member, "POST", `/santa/${gameId}/join`),
      ];
      for (const view of responses) expectOnlyOwnList(member, view);
      // Свой — только в своём «me»: и в игре, и в списке игр (OR01).
      expect(responses[0]?.me).toHaveProperty("wishlist");
      expect(responses[1]?.me?.wishlist?.id).toBe(
        chosen.get(member.id)?.[0]?.id,
      );
    }
    // Письма — по новому выбору: у каждого Санты желание из второго
    // вишлиста подопечного, названия вишлиста в письме нет.
    for (const member of everyone) {
      const view = await ok<SantaView>(member, "GET", `/santa/${gameId}`);
      const ward = view.me?.ward;
      const wardIndex = everyone.findIndex((entry) => entry.id === ward?.id);
      expect(wardIndex).toBeGreaterThanOrEqual(0);
      expect(ward?.wishlist.map((item) => item.custom?.title)).toEqual([
        `Подарок ${wardIndex}-2`,
      ]);
    }
    // Чужой и гость без профиля — тоже ничего.
    const stranger = await person("Чужой");
    expectOnlyOwnList(
      stranger,
      await ok<SantaView>(stranger, "GET", `/santa/${gameId}`),
    );
    const guest = await app.inject({
      method: "GET",
      url: `/v1/santa/${gameId}`,
    });
    expectOnlyOwnList(stranger, guest.json());
  }, 120_000);

  it("M04: снимок жеребьёвки и статус — по выбранному вишлисту, а не по всем желаниям", async () => {
    const { owner, everyone, gameId } = await fullGame(3);
    // У всех пять желаний в «Общем» (в бюджете); один участник выбрал пустой
    // «Новый год».
    for (const member of everyone) {
      for (let index = 1; index <= 5; index += 1) {
        await ok(member, "POST", "/wishlist/items", {
          title: `Общее ${index}`,
          priceMin: 500,
        });
      }
    }
    const picky = everyone[1] as Person;
    const newYear = await ok<Wishlist>(picky, "POST", "/wishlists", {
      name: "Новый год",
    });
    await ok(picky, "POST", `/santa/${gameId}/wishlist`, {
      wishlistId: newYear.id,
    });
    const view = await ok<SantaView>(owner, "GET", `/santa/${gameId}`);
    expect(view.members.find((member) => member.id === picky.id)).toMatchObject(
      { hasWishlist: false, wishesInBudget: 0 },
    );
    await ok(owner, "POST", `/santa/${gameId}/draw`);
    const [row] = await database.db
      .select({ snapshot: santaGames.drawSnapshot })
      .from(santaGames)
      .where(eq(santaGames.id, gameId));
    expect(row?.snapshot).toEqual({
      members: 3,
      invitedDropped: 0,
      withWishlist: 2,
      enoughInBudget: 2,
    });
  });
});
