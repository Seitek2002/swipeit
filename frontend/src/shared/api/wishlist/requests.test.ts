import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setRemoteToken } from "@/shared/store";

import { httpTransport } from "../http-transport";
import { remoteTransport } from "../remote-transport";
import { type Transport, getTransport, setTransport } from "../transport";
import {
  activateWishlist,
  copyWishlistItem,
  createWishlist,
  deleteWishlist,
  getUserWishlists,
  getWishlists,
  moveWishlistItem,
  updateWishlist,
} from "./lists";
import {
  createCustomWish,
  createSwipe,
  dismissGivenHint,
  getMyWishlist,
  getUserWishlist,
  reorderWishlist,
  shareWishlist,
  updateWishlistMeta,
} from "./requests";

// Запросы нескольких вишлистов (spec-multi-wishlists L08) — против
// контракта core, без обработчиков мока: транспорт подменён.

process.env.NEXT_PUBLIC_API_URL = "http://api.test/v1";

const original = getTransport();
const request = vi.fn<Transport["request"]>();

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({});
  setTransport({ request: request as Transport["request"] });
});

afterEach(() => {
  setTransport(original);
  vi.unstubAllGlobals();
});

const callOf = (index = 0) => request.mock.calls[index] ?? [];

describe("ряд вишлистов", () => {
  it("CRUD и главный — маршруты контракта", async () => {
    await getWishlists();
    await createWishlist({ name: "Новый год", makeActive: true });
    await updateWishlist("wl_a/b", { name: "ДР" });
    await deleteWishlist("wl_1");
    await activateWishlist("wl_1");
    expect(request.mock.calls.map(([method, path]) => [method, path])).toEqual([
      ["GET", "/wishlists"],
      ["POST", "/wishlists"],
      ["PATCH", "/wishlists/wl_a%2Fb"],
      ["DELETE", "/wishlists/wl_1"],
      ["POST", "/wishlists/wl_1/activate"],
    ]);
    expect(callOf(1)[2]).toEqual({ name: "Новый год", makeActive: true });
    expect(callOf(2)[2]).toEqual({ name: "ДР" });
  });

  it("перемещение и копия желания", async () => {
    await moveWishlistItem("wi_1", { wishlistId: "wl_2" });
    await moveWishlistItem("wi_1", { wishlistId: "wl_1", order: -3 });
    await copyWishlistItem("wi_1", { wishlistId: "wl_2" });
    expect(callOf(0)).toEqual([
      "POST",
      "/wishlist/items/wi_1/move",
      { wishlistId: "wl_2" },
    ]);
    expect(callOf(1)[2]).toEqual({ wishlistId: "wl_1", order: -3 });
    expect(callOf(2)).toEqual([
      "POST",
      "/wishlist/items/wi_1/copy",
      { wishlistId: "wl_2" },
    ]);
  });

  it("вишлисты друга: ряд и выбранный через ?list", async () => {
    await getUserWishlists("u_1");
    await getUserWishlist("u_1", { listId: "wl_9" });
    await getUserWishlist("u_1");
    expect(callOf(0).slice(0, 2)).toEqual(["GET", "/users/u_1/wishlists"]);
    expect(callOf(1)[3]).toEqual({ list: "wl_9" });
    expect(callOf(2)[3]).toBeUndefined();
  });
});

describe("wishlistId в прежних маршрутах", () => {
  it("без вишлиста — запросы как раньше", async () => {
    await getMyWishlist();
    await reorderWishlist(["a", "b"]);
    await shareWishlist();
    await dismissGivenHint();
    expect(callOf(0)).toEqual(["GET", "/wishlist", undefined, undefined]);
    expect(callOf(1)[2]).toEqual({ ids: ["a", "b"] });
    expect(callOf(2)[2]).toBeUndefined();
    expect(callOf(3)[2]).toBeUndefined();
  });

  it("с вишлистом — wishlistId в теле, list в query", async () => {
    await getMyWishlist("wl_2");
    await reorderWishlist(["a"], { wishlistId: "wl_2" });
    await shareWishlist({ wishlistId: "wl_2" });
    await dismissGivenHint({ wishlistId: "wl_2" });
    await updateWishlistMeta({ message: "Привет", wishlistId: "wl_2" });
    await createCustomWish({ title: "Плед", wishlistId: "wl_2" });
    await createSwipe({
      context: { kind: "self" },
      decision: "like",
      productId: "p_1",
      wishlistId: "wl_2",
    });
    expect(callOf(0)[3]).toEqual({ list: "wl_2" });
    for (const index of [1, 2, 3, 4, 5, 6]) {
      expect(callOf(index)[2]).toMatchObject({ wishlistId: "wl_2" });
    }
  });

  it("контекст React Query вместо listId не уходит в ?list", async () => {
    await (getMyWishlist as (context: unknown) => Promise<unknown>)({
      queryKey: ["wishlist", "mine"],
    });
    expect(callOf(0)[3]).toBeUndefined();
  });
});

describe("транспорты", () => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  it("remote передаёт ?list", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(json(200, { items: [] })),
    );
    vi.stubGlobal("fetch", fetchMock);
    setRemoteToken("tok");
    setTransport(remoteTransport);
    await getMyWishlist("wl_2");
    await getUserWishlist("u_1", { listId: "wl_3" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://api.test/v1/wishlist?list=wl_2",
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "http://api.test/v1/users/u_1/wishlist?list=wl_3",
    );
    setRemoteToken(null);
  });

  it("lan сохраняет причину ошибки «Этот вишлист удалили»", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() =>
        Promise.resolve(
          json(404, {
            code: "NOT_FOUND",
            message: "Этот вишлист удалили",
            reason: "WISHLIST_DELETED",
          }),
        ),
      ),
    );
    await expect(
      httpTransport.request("GET", "/share/abcdefghij"),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      reason: "WISHLIST_DELETED",
    });
  });
});
