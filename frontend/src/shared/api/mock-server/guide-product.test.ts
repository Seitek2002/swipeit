import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";

import { GUIDE_PRODUCT_ID } from "@/shared/config";

import type { CatalogStores, FeedResponse } from "../catalog/types";
import type { User } from "../users/types";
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

// Обучающая карточка на настоящем каталоге Товароведа (TECH_SPEC §6,
// «Алгоритм ленты», п. 2). Если товар уберут из каталога или он перестанет
// подходить, тест упадёт сразу, а не на показе: его обложка вшита в HTML.
const catalogPath = fileURLToPath(
  new URL("../../../../../catalog/products.json", import.meta.url),
);
const { items: products } = parseProducts(
  JSON.parse(readFileSync(catalogPath, "utf8")),
);

const NOW = new Date(2026, 10, 27, 12).getTime();

let server: MockServer;

const call = <T>(
  method: "GET" | "PATCH" | "POST",
  path: string,
  userId: null | string,
  body?: unknown,
  query?: Record<string, unknown>,
) => server.handle({ method, path, userId, body, query }) as Promise<T>;

const feed = (userId: string, filters?: unknown) =>
  call<FeedResponse>("GET", "/catalog/feed", userId, undefined, {
    context: "self",
    ...(filters ? { filters: JSON.stringify(filters) } : {}),
  });

beforeEach(() => {
  const clock = createFixedClock(NOW);
  server = createMockServer({
    catalog: createMemoryCatalog(products),
    clock,
    db: createMemoryDb(async () =>
      createSeedDb({ products, now: clock.now() }),
    ),
    realtime: createRecordingRealtime(),
    random: createSeededRandom("guide"),
    settings: createMemorySettings(),
  });
});

describe("обучающая карточка в каталоге", () => {
  it("каталог проходит схему целиком; kids — только у вещей для детей", () => {
    const raw = JSON.parse(readFileSync(catalogPath, "utf8")) as unknown[];
    expect(parseProducts(raw).dropped).toEqual([]);
    // Обучающая карточка — не детская: иначе своя лента её не покажет.
    expect(products.find((p) => p.id === GUIDE_PRODUCT_ID)?.kids).toBe(
      undefined,
    );
  });

  it(`${GUIDE_PRODUCT_ID} есть, для всех и с 2+ фото`, () => {
    const guide = products.find((p) => p.id === GUIDE_PRODUCT_ID);
    expect(guide).toBeDefined();
    expect(guide?.audience).toBe("all");
    expect(guide?.images.length).toBeGreaterThanOrEqual(2);
  });

  it("новый профиль: первая карточка — он, в первой порции 10 разных категорий", async () => {
    const user = await call<User>("POST", "/users", null, {});
    const page = await feed(user.id);
    expect(page.items[0]?.id).toBe(GUIDE_PRODUCT_ID);
    expect(new Set(page.items.map((p) => p.category)).size).toBe(10);
  });

  it("подсказка отмечена — обычная лента; «Показать обучение снова» — снова он", async () => {
    const user = await call<User>("POST", "/users", null, {});
    await call("POST", "/me/hints", user.id, { id: "deck_guide" });
    expect((await feed(user.id)).items[0]?.id).not.toBe(GUIDE_PRODUCT_ID);
    await call("POST", "/demo/hints/reset", user.id);
    expect((await feed(user.id)).items[0]?.id).toBe(GUIDE_PRODUCT_ID);
  });

  it("с фильтром «до 2 000 сом» — его нет, первая карточка в бюджете, её «Хочу» — в вишлисте (решение PM 29.11)", async () => {
    const user = await call<User>("POST", "/users", null, {});
    const page = await feed(user.id, {
      budget: { min: 0, max: 2000 },
      categories: [],
      marketplaces: [],
    });
    expect(page.items.map((p) => p.id)).not.toContain(GUIDE_PRODUCT_ID);
    expect(page.items.length).toBeGreaterThan(1);
    expect(page.items.every((p) => p.priceMin <= 2000)).toBe(true);
    // Слой гайда клиент кладёт на первую карточку — её «Хочу» как обычно.
    const first = page.items[0]!;
    await call("POST", "/swipes", user.id, {
      productId: first.id,
      decision: "like",
      context: { kind: "self" },
    });
    const wishlist = await call<{
      items: Array<{ source: { productId?: string } }>;
    }>("GET", "/wishlist", user.id);
    expect(wishlist.items.map((item) => item.source.productId)).toEqual([
      first.id,
    ]);
  });

  it("гость выбрал этот подарок другу — в своей ленте он не первый, бронь снял — снова первый", async () => {
    const owner = await call<User>("POST", "/users", null, {});
    await call("PATCH", "/me", owner.id, { name: "Бакыт" });
    await call("POST", "/swipes", owner.id, {
      productId: GUIDE_PRODUCT_ID,
      decision: "like",
      context: { kind: "self" },
    });
    const guest = await call<User>("POST", "/users", null, {});
    await call("PATCH", "/me", guest.id, { name: "Асель" });
    const reservation = await call<{ id: string }>(
      "POST",
      "/reservations",
      guest.id,
      { ownerId: owner.id, itemKey: GUIDE_PRODUCT_ID },
    );
    expect((await feed(guest.id)).items[0]?.id).not.toBe(GUIDE_PRODUCT_ID);
    await server.handle({
      method: "DELETE",
      path: `/reservations/${reservation.id}`,
      userId: guest.id,
    });
    expect((await feed(guest.id)).items[0]?.id).toBe(GUIDE_PRODUCT_ID);
  });
});

describe("магазины для фильтра (UX-аудит M1)", () => {
  it("только магазины с товарами; «другие» — доменами, по убыванию числа товаров", async () => {
    const stores = await call<CatalogStores>("GET", "/catalog/stores", null);
    expect(stores.marketplaces).toEqual(["aliexpress", "wildberries"]);
    expect(stores.shops.slice(0, 3)).toEqual([
      "kivano.kg",
      "labirint.ru",
      "sulpak.kg",
    ]);
    expect(stores.marketplaces).not.toContain("other");
  });
});
