import {
  DEFAULT_WISHLIST_NAME,
  LEGACY_DEFAULT_WISHLIST_NAME,
} from "@swipeit/core/logic/wishlists";
import { describe, expect, it } from "vitest";

import { createEmptyDb, parseDb } from "./db";
import { defaultWishlistIdOf } from "./wishlists";

describe("чтение базы", () => {
  it("нет данных — null (база создаётся из сида)", () => {
    expect(parseDb(null)).toBeNull();
    expect(parseDb("")).toBeNull();
  });

  it("битый JSON — broken (база пересоздаётся, тост)", () => {
    expect(parseDb("{сломано")).toBe("broken");
  });

  it("JSON не по схеме — broken", () => {
    expect(parseDb(JSON.stringify({ version: 1, users: "не объект" }))).toBe(
      "broken",
    );
    expect(parseDb(JSON.stringify({ ...createEmptyDb(), version: 2 }))).toBe(
      "broken",
    );
  });

  it("правильная база читается как есть", () => {
    const db = createEmptyDb();
    expect(parseDb(JSON.stringify(db))).toEqual(db);
  });

  it("база до нескольких вишлистов читается без сброса: «Общий» с поводом и сообщением из meta, желания — в нём", () => {
    const old = createEmptyDb() as Record<string, unknown>;
    delete old.wishlists;
    delete old.activeWishlist;
    const raw = {
      ...old,
      users: {
        u_dana: {
          id: "u_dana",
          name: "Дана",
          avatarColor: "rose",
          interests: [],
          audience: "all",
          isBot: false,
          createdAt: "2026-11-01T00:00:00.000Z",
        },
      },
      wishlistItems: {
        u_dana: [
          {
            id: "wi_1",
            ownerId: "u_dana",
            source: { kind: "product", productId: "p_0001" },
            priority: "normal",
            order: 0,
            status: "active",
            addedAt: "2026-11-02T00:00:00.000Z",
          },
        ],
      },
      wishlistMeta: {
        u_dana: {
          ownerId: "u_dana",
          hideReservationCount: false,
          occasion: { kind: "birthday", date: "2027-03-14" },
          message: "Буду рада",
          dismissedGivenHintFor: "2026-03-14",
        },
      },
    };
    const db = parseDb(JSON.stringify(raw));
    if (db === null || db === "broken") throw new Error("база сброшена");
    expect(db.version).toBe(1);
    const id = defaultWishlistIdOf("u_dana");
    expect(db.wishlists.u_dana).toEqual([
      {
        id,
        ownerId: "u_dana",
        name: DEFAULT_WISHLIST_NAME,
        isDefault: true,
        occasion: { kind: "birthday", date: "2027-03-14" },
        message: "Буду рада",
        dismissedGivenHintFor: "2026-03-14",
        createdAt: "2026-11-01T00:00:00.000Z",
      },
    ]);
    expect(db.activeWishlist).toEqual({});
    expect(db.wishlistItems.u_dana?.map((item) => item.wishlistId)).toEqual([
      id,
    ]);
    // Повторное чтение ничего не меняет.
    expect(parseDb(JSON.stringify(db))).toEqual(db);
  });

  it("«Общий» демо-базы — «Мои желания», как миграция 0017; переименованный и повтор названия — как были", () => {
    const user = (id: string) => ({
      id,
      name: id,
      avatarColor: "rose",
      interests: [],
      audience: "all",
      isBot: false,
      createdAt: "2026-11-01T00:00:00.000Z",
    });
    const list = (
      id: string,
      ownerId: string,
      name: string,
      isDefault: boolean,
    ) => ({
      id,
      ownerId,
      name,
      isDefault,
      createdAt: "2026-11-01T00:00:00.000Z",
    });
    const raw = {
      ...createEmptyDb(),
      users: { u_a: user("u_a"), u_b: user("u_b"), u_c: user("u_c") },
      wishlists: {
        u_a: [list("wl_a", "u_a", LEGACY_DEFAULT_WISHLIST_NAME, true)],
        u_b: [list("wl_b", "u_b", "Всё подряд", true)],
        u_c: [
          list("wl_c", "u_c", LEGACY_DEFAULT_WISHLIST_NAME, true),
          list("wl_c2", "u_c", "мои желания", false),
        ],
      },
    };
    const db = parseDb(JSON.stringify(raw));
    if (db === null || db === "broken") throw new Error("база сброшена");
    expect(db.wishlists.u_a?.[0]?.name).toBe(DEFAULT_WISHLIST_NAME);
    expect(db.wishlists.u_b?.[0]?.name).toBe("Всё подряд");
    expect(db.wishlists.u_c?.map((entry) => entry.name)).toEqual([
      LEGACY_DEFAULT_WISHLIST_NAME,
      "мои желания",
    ]);
  });
});
