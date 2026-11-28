import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";

import { decodeWishlist } from "@/shared/lib/share-codec";

import type { User } from "../users/types";
import type {
  ExternalWishlist,
  FriendWishlistsResponse,
  GuestWishlist,
  MyReservation,
  OpenedWishlist,
  ReservationsView,
  SwipeResponse,
  Wishlist,
  WishlistsResponse,
} from "../wishlist/types";
import {
  createFixedClock,
  createMemoryCatalog,
  createMemoryDb,
  createMemorySettings,
  createRecordingRealtime,
} from "./adapters/memory";
import { parseProducts } from "./catalog-parse";
import { isApiError } from "./errors";
import { createSeededRandom } from "./random";
import { createSeedDb } from "./seed";
import { type MockServer, createMockServer } from "./server";

// Ссылка-снимок, гость, друзья и брони по вишлисту в моке
// (spec-multi-wishlists L06, §3.5–§3.7, §5.2). Тот же сценарий на моке и
// сервере — backend/test/contract/wishlist-share.test.ts.
const stubPath = fileURLToPath(
  new URL("../../../../catalog-stub/products.json", import.meta.url),
);
const { items: products } = parseProducts(
  JSON.parse(readFileSync(stubPath, "utf8")),
);

const NOW = new Date(2026, 10, 28, 12).getTime();

let server: MockServer;
let db: ReturnType<typeof createMemoryDb>;
let realtime: ReturnType<typeof createRecordingRealtime>;

const call = <T>(
  method: "DELETE" | "GET" | "PATCH" | "POST",
  path: string,
  userId: null | string,
  body?: unknown,
  query?: Record<string, unknown>,
) => server.handle({ method, path, userId, body, query }) as Promise<T>;

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (isApiError(error) ? error : null),
  );

const productId = (index: number) => products[index]?.id ?? "";

const person = async (name?: string) => {
  const user = await call<User>("POST", "/users", null, {});
  if (name) await call("PATCH", "/me", user.id, { name });
  return user.id;
};

const like = (userId: string, index: number, wishlistId?: string) =>
  call<SwipeResponse>("POST", "/swipes", userId, {
    productId: productId(index),
    decision: "like",
    context: { kind: "self" },
    ...(wishlistId ? { wishlistId } : {}),
  });

// Дана: 5 «Хочу» в «Общем», «День рождения» с двумя подарками.
const dana = async () => {
  const owner = await person("Дана");
  await call("PATCH", "/me", owner, { birthday: "12-05" });
  for (let index = 0; index < 5; index += 1) await like(owner, index);
  const birthday = await call<Wishlist>("POST", "/wishlists", owner, {
    name: "День рождения",
    occasion: { kind: "birthday" },
  });
  await like(owner, 5, birthday.id);
  await like(owner, 6, birthday.id);
  const { lists } = await call<WishlistsResponse>("GET", "/wishlists", owner);
  return {
    owner,
    birthday,
    common: lists.find((list) => list.isDefault)?.id ?? "",
  };
};

const share = (owner: string, wishlistId?: string) =>
  call<{ url: string }>(
    "POST",
    "/wishlist/share",
    owner,
    wishlistId ? { wishlistId } : undefined,
  );

// Снимок из пути «/w/?d=…» как есть: в кодировке lz-string есть «+», а
// URLSearchParams превратил бы его в пробел.
const encodedOf = (url: string) => url.slice(url.indexOf("?d=") + 3);

const open = (userId: string, url: string) =>
  call<ExternalWishlist>("POST", "/external-wishlists", userId, {
    encoded: encodedOf(url),
  });

// Подружить двоих напрямую в базе — как befriend контрактного клиента.
const befriend = (a: string, b: string) =>
  db.write((data) => {
    data.friends[a] = [...new Set([...(data.friends[a] ?? []), b])];
    data.friends[b] = [...new Set([...(data.friends[b] ?? []), a])];
  });

const keysOf = (view: ReservationsView) =>
  view.role === "guest" ? view.items.map((item) => item.itemKey) : [];

beforeEach(() => {
  const clock = createFixedClock(NOW);
  realtime = createRecordingRealtime();
  db = createMemoryDb(async () => createSeedDb({ products, now: clock.now() }));
  server = createMockServer({
    catalog: createMemoryCatalog(products),
    clock,
    db,
    multiWishlists: true,
    realtime,
    random: createSeededRandom("wishlist-share"),
    settings: createMemorySettings(),
  });
});

describe("ссылка-снимок по вишлисту (L06)", () => {
  it("снимок — только этот вишлист, с названием и id; у «Общего» — без них; триггер ботам — с вишлистом", async () => {
    const { owner, birthday, common } = await dana();
    const link = await share(owner, birthday.id);
    const decoded = decodeWishlist(encodedOf(link.url));
    expect(decoded?.items.map((item) => item.productId)).toEqual([
      productId(6),
      productId(5),
    ]);
    expect(decoded).toMatchObject({
      listName: "День рождения",
      listId: birthday.id,
      occasion: { kind: "birthday", date: "2026-12-05" },
    });
    expect(realtime.events).toContainEqual(
      expect.objectContaining({
        type: "trigger",
        name: "wishlist:shared",
        wishlistId: birthday.id,
      }),
    );

    const main = decodeWishlist(encodedOf((await share(owner, common)).url));
    expect(main?.items).toHaveLength(5);
    expect(main?.listName).toBeUndefined();
    expect(main?.listId).toBeUndefined();
    // Без wishlistId — «Общий» (старый клиент).
    expect((await share(owner)).url).toBe((await share(owner, common)).url);
  });

  it("гость снимка видит брони только его ключей — по share и по открытым снимкам; чужой ключ — NOT_FOUND", async () => {
    const { owner, birthday } = await dana();
    const friend = await person("Нурай");
    await call("POST", "/reservations", friend, {
      ownerId: owner,
      itemKey: productId(0),
    });
    await call("POST", "/reservations", friend, {
      ownerId: owner,
      itemKey: productId(5),
    });
    const guest = await person("Гость");
    const external = await open(guest, (await share(owner, birthday.id)).url);
    expect(external.meta).toMatchObject({
      listName: "День рождения",
      listId: birthday.id,
    });
    const byShare = await call<ReservationsView>(
      "GET",
      "/reservations",
      guest,
      undefined,
      { ownerId: owner, share: external.id },
    );
    expect(keysOf(byShare)).toEqual([productId(5)]);
    // Без share — по снимкам, которые гость открывал.
    const byOpened = await call<ReservationsView>(
      "GET",
      "/reservations",
      guest,
      undefined,
      { ownerId: owner },
    );
    expect(keysOf(byOpened)).toEqual([productId(5)]);

    const foreign = await failure(
      call("POST", "/reservations", guest, {
        ownerId: owner,
        itemKey: productId(1),
        share: external.id,
      }),
    );
    expect(foreign).toMatchObject({
      code: "NOT_FOUND",
      message: "Такого желания нет",
    });
  });

  it("вишлист удалили — снимок «Этот вишлист удалили»; «Открывал по ссылке» — deleted, «Я дарю» — без пути", async () => {
    const { owner, birthday } = await dana();
    const link = await share(owner, birthday.id);
    const guest = await person("Гость");
    const external = await open(guest, link.url);
    await call("POST", "/reservations", guest, {
      ownerId: owner,
      itemKey: productId(5),
      share: external.id,
    });
    const [before] = await call<OpenedWishlist[]>(
      "GET",
      "/me/opened-wishlists",
      guest,
    );
    expect(before).toMatchObject({ listName: "День рождения", url: link.url });
    const [mine] = await call<MyReservation[]>(
      "GET",
      "/me/reservations",
      guest,
    );
    expect(mine).toMatchObject({
      byLink: true,
      wishlistUrl: link.url,
      occasion: { kind: "birthday", date: "2026-12-05" },
    });

    await call("DELETE", `/wishlists/${birthday.id}`, owner);
    expect(await failure(open(guest, link.url))).toMatchObject({
      code: "NOT_FOUND",
      reason: "WISHLIST_DELETED",
    });
    const [after] = await call<OpenedWishlist[]>(
      "GET",
      "/me/opened-wishlists",
      guest,
    );
    expect(after).toMatchObject({ deleted: true });
    expect(after).not.toHaveProperty("listName");
    const [still] = await call<MyReservation[]>(
      "GET",
      "/me/reservations",
      guest,
    );
    expect(still).toMatchObject({ byLink: true, itemKey: productId(5) });
    expect(still).not.toHaveProperty("wishlistUrl");
  });

  it("друг: только непустые вишлисты, первым — с ближайшей датой; пустой и чужой — NOT_FOUND; не-другу ряд — NOT_FOUND", async () => {
    const { owner, birthday, common } = await dana();
    const empty = await call<Wishlist>("POST", "/wishlists", owner, {
      name: "Для себя",
    });
    const friend = await person("Нурай");
    await befriend(owner, friend);

    const view = await call<FriendWishlistsResponse>(
      "GET",
      `/users/${owner}/wishlists`,
      friend,
    );
    expect(view.lists.map((list) => [list.id, list.activeCount])).toEqual([
      [common, 5],
      [birthday.id, 2],
    ]);
    expect(JSON.stringify(view)).not.toContain("Для себя");
    expect(view.openId).toBe(birthday.id);
    const first = await call<GuestWishlist>(
      "GET",
      `/users/${owner}/wishlist`,
      friend,
    );
    expect(first.list).toEqual({
      id: birthday.id,
      name: "День рождения",
      showName: true,
    });
    const main = await call<GuestWishlist>(
      "GET",
      `/users/${owner}/wishlist`,
      friend,
      undefined,
      { list: common },
    );
    expect(main.list).toMatchObject({ id: common, showName: false });
    expect(main.items).toHaveLength(5);
    expect(
      await failure(
        call("GET", `/users/${owner}/wishlist`, friend, undefined, {
          list: empty.id,
        }),
      ),
    ).toMatchObject({ code: "NOT_FOUND" });
    const stranger = await person("Чужой");
    expect(
      await failure(call("GET", `/users/${owner}/wishlists`, stranger)),
    ).toMatchObject({ code: "NOT_FOUND" });
  });
});
