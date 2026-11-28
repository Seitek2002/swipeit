import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";

import type { User } from "../users/types";
import type {
  CopyItemResponse,
  GivenItemResponse,
  MoveItemResponse,
  SwipeResponse,
  Wishlist,
  WishlistItem,
  WishlistResponse,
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
import { createSeededRandom } from "./random";
import { createSeedDb } from "./seed";
import { type MockServer, createMockServer } from "./server";

// Желания по вишлистам в моке (spec-multi-wishlists L05) — то, чего нет в
// контракт-тестах: старые строки без wishlistId, куда записан «Хочу» в
// свайпе, «Отменить» «подарили» только для своего действия, события.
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

const newUser = async () =>
  (
    await call<User>("POST", "/users", null, {
      name: "Тест",
      avatarColor: "mint",
      interests: ["gadgets"],
      audience: "all",
    })
  ).id;

const productId = (index: number) => products[index]?.id ?? "";

const like = async (userId: string, index: number, wishlistId?: string) =>
  call<SwipeResponse>("POST", "/swipes", userId, {
    productId: productId(index),
    decision: "like",
    context: { kind: "self" },
    ...(wishlistId ? { wishlistId } : {}),
  });

const wishlist = (userId: string, list?: string) =>
  call<WishlistResponse>(
    "GET",
    "/wishlist",
    userId,
    undefined,
    list ? { list } : undefined,
  );

const createList = (userId: string, name: string) =>
  call<Wishlist>("POST", "/wishlists", userId, { name });

const defaultIdOf = async (userId: string) =>
  (await call<WishlistsResponse>("GET", "/wishlists", userId)).activeId;

beforeEach(() => {
  const clock = createFixedClock(NOW);
  realtime = createRecordingRealtime();
  db = createMemoryDb(async () => createSeedDb({ products, now: clock.now() }));
  server = createMockServer({
    catalog: createMemoryCatalog(products),
    clock,
    db,
    realtime,
    random: createSeededRandom("test"),
    settings: createMemorySettings(),
  });
});

describe("свайп и вишлист", () => {
  it("в свайпе записано, куда лёг «Хочу»; у «Мимо» вишлиста нет", async () => {
    const userId = await newUser();
    const home = await createList(userId, "Для дома");
    await like(userId, 0, home.id);
    await like(userId, 1);
    await call("POST", "/swipes", userId, {
      productId: productId(2),
      decision: "pass",
      context: { kind: "self" },
    });
    const swipes = (await db.read()).productSwipes.filter(
      (swipe) => swipe.userId === userId,
    );
    const defaultId = await defaultIdOf(userId);
    expect(swipes.map((swipe) => [swipe.productId, swipe.wishlistId])).toEqual([
      [productId(0), home.id],
      [productId(1), defaultId],
      [productId(2), undefined],
    ]);
  });

  it("вишлист, куда лёг «Хочу», удалили — «Мимо» убирает желание из «Общего»", async () => {
    const userId = await newUser();
    const home = await createList(userId, "Для дома");
    await like(userId, 0, home.id);
    await call("DELETE", `/wishlists/${home.id}`, userId);
    expect((await wishlist(userId)).items).toHaveLength(1);
    await call("POST", "/swipes", userId, {
      productId: productId(0),
      decision: "pass",
      context: { kind: "self" },
    });
    expect((await wishlist(userId)).items).toEqual([]);
  });
});

describe("старые строки без wishlistId", () => {
  it("лежат в «Общем»: переезжают, копируются, считаются в порог один раз", async () => {
    const userId = await newUser();
    const home = await createList(userId, "Для дома");
    // Строка, записанная до нескольких вишлистов, — без wishlistId.
    await db.write((draft) => {
      draft.wishlistItems[userId] = [
        {
          id: "wi_old",
          ownerId: userId,
          source: { kind: "product", productId: productId(0) },
          priority: "normal",
          order: 0,
          status: "active",
          addedAt: new Date(NOW).toISOString(),
        },
      ];
    });
    const copied = await call<CopyItemResponse>(
      "POST",
      "/wishlist/items/wi_old/copy",
      userId,
      { wishlistId: home.id },
    );
    expect(copied.alreadyThere).toBe(false);
    expect((await wishlist(userId)).wishCount).toBe(1);
    const moved = await call<MoveItemResponse>(
      "POST",
      "/wishlist/items/wi_old/move",
      userId,
      { wishlistId: home.id },
    );
    expect(moved).toMatchObject({
      merged: true,
      from: { wishlistId: await defaultIdOf(userId), order: 0 },
      item: { id: copied.item.id },
    });
    expect((await wishlist(userId)).items).toEqual([]);
    expect((await wishlist(userId, home.id)).items).toHaveLength(1);
  });
});

describe("«Мне это подарили» по копиям", () => {
  it("«Отменить» возвращает только строки этого «подарили»", async () => {
    const userId = await newUser();
    const newYear = await createList(userId, "Новый год");
    const id = (await like(userId, 0)).wishlistItemId ?? "";
    // Подарок, отмеченный раньше другим «подарили», остаётся в «Подарили».
    const copyId = (
      await call<CopyItemResponse>(
        "POST",
        `/wishlist/items/${id}/copy`,
        userId,
        { wishlistId: newYear.id },
      )
    ).item.id;
    await call("POST", `/wishlist/items/${copyId}/given`, userId, {
      at: "2026-01-01T10:00:00.000Z",
    });
    // Первое «подарили» отметило обе копии; вернуть «Общий» без undo.
    await call("POST", `/wishlist/items/${id}/restore`, userId);
    const marked = await call<GivenItemResponse>(
      "POST",
      `/wishlist/items/${id}/given`,
      userId,
      { at: "2026-11-25T10:00:00.000Z", fromName: "Нурай" },
    );
    expect(marked.alsoGiven).toEqual([]);
    await call("POST", `/wishlist/items/${id}/restore`, userId, {
      undo: true,
    });
    expect((await wishlist(userId)).items).toMatchObject([
      { id, status: "active" },
    ]);
    expect((await wishlist(userId, newYear.id)).items).toMatchObject([
      {
        id: copyId,
        status: "given",
        given: { at: "2026-01-01T10:00:00.000Z" },
      },
    ]);
  });

  it("перемещение, копия и «подарили» публикуют db:changed со scope wishlist", async () => {
    const userId = await newUser();
    const home = await createList(userId, "Для дома");
    const id = (await like(userId, 0)).wishlistItemId ?? "";
    const scopes: unknown[] = [];
    const last = () => {
      const event = realtime.events.at(-1);
      return event && "scope" in event ? event.scope : [];
    };
    await call("POST", `/wishlist/items/${id}/copy`, userId, {
      wishlistId: home.id,
    });
    scopes.push(last());
    await call("POST", `/wishlist/items/${id}/move`, userId, {
      wishlistId: home.id,
    });
    scopes.push(last());
    const [item] = (await wishlist(userId, home.id)).items as WishlistItem[];
    await call("POST", `/wishlist/items/${item?.id}/given`, userId, {
      at: "2026-11-25T10:00:00.000Z",
    });
    scopes.push(last());
    expect(scopes).toEqual([
      ["wishlist"],
      ["wishlist"],
      ["wishlist", "reservations"],
    ]);
  });
});
