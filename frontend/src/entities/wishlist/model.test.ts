import { DEFAULT_WISHLIST_NAME } from "@swipeit/core/logic/wishlists";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  type Transport,
  type WishlistsResponse,
  getTransport,
  setTransport,
} from "@/shared/api";

import {
  isWishlistDeleted,
  isWishlistMissing,
  wishlistQuery,
  wishlistsStateOf,
} from "./model";

const original = getTransport();
const request = vi.fn<Transport["request"]>();

beforeEach(() => {
  request.mockReset();
  request.mockImplementation((_method, path, _body, query) =>
    Promise.resolve({ path, list: query?.list ?? null } as never),
  );
  setTransport({ request: request as Transport["request"] });
});

afterEach(() => setTransport(original));

describe("свой вишлист по ключу (spec L08)", () => {
  it("переключение вишлистов не перечитывает соседние", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
    });
    const observer = new QueryObserver(queryClient, wishlistQuery());
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().data).toBeTruthy(),
    );

    observer.setOptions(wishlistQuery("wl_ny"));
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().data).toMatchObject({ list: "wl_ny" }),
    );
    observer.setOptions(wishlistQuery("wl_home"));
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().data).toMatchObject({
        list: "wl_home",
      }),
    );
    // Обратно — из кэша, без запросов.
    observer.setOptions(wishlistQuery("wl_ny"));
    observer.setOptions(wishlistQuery());
    expect(observer.getCurrentResult().data).toMatchObject({ list: null });

    expect(request.mock.calls.map((call) => call[3]?.list ?? null)).toEqual([
      null,
      "wl_ny",
      "wl_home",
    ]);
    unsubscribe();
    queryClient.clear();
  });
});

const LISTS: WishlistsResponse = {
  activeId: "wl_ny",
  lists: [
    {
      id: "wl_main",
      name: DEFAULT_WISHLIST_NAME,
      isDefault: true,
      activeCount: 3,
      givenCount: 0,
      cover: [],
    },
    {
      id: "wl_ny",
      name: "Новый год",
      isDefault: false,
      activeCount: 1,
      givenCount: 0,
      cover: [],
    },
  ],
};

describe("wishlistsStateOf", () => {
  it("флаг выключен — ряда нет, как раньше", () => {
    expect(wishlistsStateOf(false, LISTS)).toMatchObject({
      enabled: false,
      hasMany: false,
      canCreate: false,
      isLoaded: true,
      lists: [],
      activeId: undefined,
    });
  });

  it("флаг включён: главный, «больше одного», лимит", () => {
    const state = wishlistsStateOf(true, LISTS);
    expect(state.active?.name).toBe("Новый год");
    expect(state.hasMany).toBe(true);
    expect(state.canCreate).toBe(true);

    const full: WishlistsResponse = {
      ...LISTS,
      lists: Array.from({ length: 10 }, (_, index) => ({
        ...LISTS.lists[0]!,
        id: `wl_${index}`,
      })),
    };
    expect(wishlistsStateOf(true, full).canCreate).toBe(false);
  });

  it("один «Общий» — без плашки и выбора", () => {
    const state = wishlistsStateOf(true, {
      activeId: "wl_main",
      lists: LISTS.lists.slice(0, 1),
    });
    expect(state.hasMany).toBe(false);
    expect(state.canCreate).toBe(true);
  });

  it("до ответа — не загружено", () => {
    expect(wishlistsStateOf(true, undefined)).toMatchObject({
      isLoaded: false,
      canCreate: false,
      lists: [],
    });
  });
});

describe("ошибки вишлиста", () => {
  it("удалённая ссылка — по причине, а не по тексту", () => {
    const deleted = new ApiError(
      404,
      "NOT_FOUND",
      "Этот вишлист удалили",
      undefined,
      "WISHLIST_DELETED",
    );
    expect(isWishlistDeleted(deleted)).toBe(true);
    expect(isWishlistDeleted(new ApiError(404, "NOT_FOUND", "Нет"))).toBe(
      false,
    );
    // Пришла по сети объектом (BroadcastChannel, structuredClone).
    expect(
      isWishlistDeleted({
        name: "ApiError",
        code: "NOT_FOUND",
        reason: "WISHLIST_DELETED",
      }),
    ).toBe(true);
  });

  it("открытый вишлист не нашёлся — NOT_FOUND", () => {
    expect(
      isWishlistMissing(new ApiError(404, "NOT_FOUND", "Вишлист не найден")),
    ).toBe(true);
    expect(isWishlistMissing(new ApiError(0, "OFFLINE", "Нет связи"))).toBe(
      false,
    );
  });
});
