import { DEFAULT_WISHLIST_NAME } from "@swipeit/core/logic/wishlists";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type Transport,
  type WishlistItem,
  type WishlistResponse,
  type WishlistsResponse,
  getTransport,
  setTransport,
  wishlistKeys,
} from "@/shared/api";

import {
  IMAGE_CLEANUP_MS,
  deleteItemMutation,
  givenCopiesCaption,
  givenToastText,
  markGivenMutation,
  moveItemMutation,
} from "./model";

const { toast, deleteCustomImage } = vi.hoisted(() => ({
  toast: vi.fn(),
  deleteCustomImage: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/shared/ui", () => ({ toast }));
vi.mock("@/shared/lib/dom", () => ({ deleteCustomImage }));

// Оптимистичные мутации по ключу вишлиста (spec-multi-wishlists L08):
// транспорт подменён — обработчики мока для move ещё в работе (L05).

const item = (
  id: string,
  wishlistId: string,
  extra: Partial<WishlistItem> = {},
): WishlistItem => ({
  id,
  ownerId: "u_1",
  source: { kind: "product", productId: `p_${id}` },
  priority: "normal",
  order: 0,
  status: "active",
  wishlistId,
  addedAt: "2026-11-28T10:00:00.000Z",
  ...extra,
});

const response = (
  listId: string,
  items: WishlistItem[],
  wishCount: number,
): WishlistResponse => ({
  givenHintIds: [],
  items,
  meta: { ownerId: "u_1", hideReservationCount: false },
  reservationCount: 0,
  wishCount,
  wishlist: {
    id: listId,
    ownerId: "u_1",
    name: listId === "wl_main" ? DEFAULT_WISHLIST_NAME : "Новый год",
    isDefault: listId === "wl_main",
    createdAt: "2026-11-01T10:00:00.000Z",
  },
});

const LISTS: WishlistsResponse = {
  activeId: "wl_main",
  lists: [
    {
      id: "wl_main",
      name: DEFAULT_WISHLIST_NAME,
      isDefault: true,
      activeCount: 2,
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

const a = item("a", "wl_main", { order: 0 });
const b = item("b", "wl_main", { order: 1 });
const c = item("c", "wl_ny");

const original = getTransport();
const request = vi.fn<Transport["request"]>();
let queryClient: QueryClient;

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, reject, resolve };
};

beforeEach(() => {
  toast.mockReset();
  deleteCustomImage.mockClear();
  request.mockReset();
  setTransport({ request: request as Transport["request"] });
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  // Главный — и под mine(), и под mine(id): экран открыл его по ?list=.
  queryClient.setQueryData(wishlistKeys.mine(), response("wl_main", [a, b], 3));
  queryClient.setQueryData(
    wishlistKeys.mine("wl_main"),
    response("wl_main", [a, b], 3),
  );
  queryClient.setQueryData(
    wishlistKeys.mine("wl_ny"),
    response("wl_ny", [c], 3),
  );
  queryClient.setQueryData(wishlistKeys.lists(), LISTS);
});

afterEach(() => {
  setTransport(original);
  queryClient.clear();
  vi.useRealTimers();
});

const mine = (listId?: string) =>
  queryClient.getQueryData<WishlistResponse>(wishlistKeys.mine(listId));
const lists = () =>
  queryClient.getQueryData<WishlistsResponse>(wishlistKeys.lists());
const countOf = (id: string) => lists()?.lists.find((list) => list.id === id);

describe("перемещение (moveItemMutation)", () => {
  it("строка сразу уходит из открытого вишлиста, счётчики ряда — тоже", async () => {
    const server = deferred<unknown>();
    request.mockReturnValueOnce(server.promise as Promise<never>);
    const observer = new MutationObserver(
      queryClient,
      moveItemMutation(queryClient),
    );
    const done = observer.mutate({
      item: a,
      to: { id: "wl_ny", name: "Новый год" },
    });
    await vi.waitFor(() =>
      expect(mine("wl_main")?.items.map((entry) => entry.id)).toEqual(["b"]),
    );
    expect(mine()?.items.map((entry) => entry.id)).toEqual(["b"]);
    // Подарок не пропал у человека — бейдж и порог прежние.
    expect(mine("wl_main")?.wishCount).toBe(3);
    expect(countOf("wl_main")?.activeCount).toBe(1);
    expect(countOf("wl_ny")?.activeCount).toBe(2);
    expect(request).toHaveBeenCalledWith("POST", "/wishlist/items/a/move", {
      wishlistId: "wl_ny",
    });

    server.resolve({
      item: { ...a, wishlistId: "wl_ny", order: -1 },
      from: { wishlistId: "wl_main", order: 0 },
      merged: false,
    });
    await done;
    expect(toast).toHaveBeenCalledWith(
      "Перенесено в «Новый год»",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Отменить" }),
      }),
    );
  });

  it("ошибка — строка и счётчики возвращаются", async () => {
    request.mockRejectedValueOnce(new Error("offline"));
    const observer = new MutationObserver(
      queryClient,
      moveItemMutation(queryClient),
    );
    await expect(
      observer.mutate({ item: a, to: { id: "wl_ny", name: "Новый год" } }),
    ).rejects.toThrow("offline");
    expect(mine("wl_main")?.items.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(mine()?.items.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(lists()).toEqual(LISTS);
    expect(toast).toHaveBeenCalledWith("Не получилось перенести", {
      tone: "error",
    });
  });

  it("«Отменить» возвращает строку на прежнее место", async () => {
    request.mockResolvedValueOnce({
      item: { ...a, wishlistId: "wl_ny", order: -1 },
      from: { wishlistId: "wl_main", order: 0 },
      merged: false,
    });
    const observer = new MutationObserver(
      queryClient,
      moveItemMutation(queryClient),
    );
    await observer.mutate({ item: a, to: { id: "wl_ny", name: "Новый год" } });
    const undo = toast.mock.calls[0]?.[1] as {
      action: { onClick: () => void };
    };
    request.mockResolvedValueOnce({});
    // Перечитывание после мутации ушло бы в транспорт — данные не нужны.
    queryClient.setQueryData(
      wishlistKeys.mine("wl_main"),
      response("wl_main", [b], 3),
    );
    undo.action.onClick();
    await vi.waitFor(() =>
      expect(mine("wl_main")?.items.map((entry) => entry.id)).toEqual([
        "a",
        "b",
      ]),
    );
    await vi.waitFor(() =>
      expect(request).toHaveBeenLastCalledWith(
        "POST",
        "/wishlist/items/a/move",
        { wishlistId: "wl_main", order: 0 },
      ),
    );
  });

  it("слияние с двойником — без «Отменить»", async () => {
    request.mockResolvedValueOnce({
      item: c,
      from: { wishlistId: "wl_main", order: 0 },
      merged: true,
    });
    const observer = new MutationObserver(
      queryClient,
      moveItemMutation(queryClient),
    );
    await observer.mutate({ item: a, to: { id: "wl_ny", name: "Новый год" } });
    expect(toast).toHaveBeenCalledWith("Уже был в «Новый год» — оставили один");
  });
});

describe("удаление и «Подарили» по вишлисту", () => {
  it("удаление сдвигает бейдж и счётчик своего вишлиста один раз", async () => {
    request.mockResolvedValueOnce({ ...a, imageOrphaned: true });
    const observer = new MutationObserver(
      queryClient,
      deleteItemMutation(queryClient),
    );
    const done = observer.mutate(a);
    await vi.waitFor(() => expect(mine()?.items).toHaveLength(1));
    // Главный закэширован дважды — разница одна.
    expect(mine()?.wishCount).toBe(2);
    expect(mine("wl_ny")?.wishCount).toBe(2);
    expect(countOf("wl_main")?.activeCount).toBe(1);
    expect(countOf("wl_ny")?.activeCount).toBe(1);
    await done;
  });

  it("фото своего желания — только если на него больше никто не ссылается", async () => {
    vi.useFakeTimers();
    const custom = item("d", "wl_main", {
      source: { kind: "custom", custom: { title: "Плед", imageKey: "img_1" } },
    });
    const observer = new MutationObserver(
      queryClient,
      deleteItemMutation(queryClient),
    );
    request.mockResolvedValueOnce({ ...custom, imageOrphaned: false });
    await observer.mutate(custom);
    vi.advanceTimersByTime(IMAGE_CLEANUP_MS + 1);
    expect(deleteCustomImage).not.toHaveBeenCalled();

    request.mockResolvedValueOnce({ ...custom, imageOrphaned: true });
    await observer.mutate(custom);
    vi.advanceTimersByTime(IMAGE_CLEANUP_MS + 1);
    expect(deleteCustomImage).toHaveBeenCalledWith("img_1");
  });

  it("«Отменить» удаления не шлёт служебное imageOrphaned", async () => {
    request.mockResolvedValueOnce({ ...a, imageOrphaned: true });
    const observer = new MutationObserver(
      queryClient,
      deleteItemMutation(queryClient),
    );
    await observer.mutate(a);
    const undo = toast.mock.calls[0]?.[1] as {
      action: { onClick: () => void };
    };
    request.mockResolvedValueOnce(a);
    undo.action.onClick();
    await vi.waitFor(() =>
      expect(request).toHaveBeenLastCalledWith(
        "POST",
        "/wishlist/items/a/undelete",
        a,
      ),
    );
  });

  it("«Подарили» переносит счётчик ряда из «Хочу» в «Подарили»", async () => {
    const server = deferred<unknown>();
    request.mockReturnValueOnce(server.promise as Promise<never>);
    const observer = new MutationObserver(
      queryClient,
      markGivenMutation(queryClient),
    );
    const done = observer.mutate({
      id: "c",
      given: { at: "2026-11-28T10:00:00.000Z" },
    });
    await vi.waitFor(() =>
      expect(mine("wl_ny")?.items[0]?.status).toBe("given"),
    );
    expect(countOf("wl_ny")).toMatchObject({ activeCount: 0, givenCount: 1 });
    // Соседний вишлист не тронут.
    expect(mine("wl_main")?.items.map((entry) => entry.status)).toEqual([
      "active",
      "active",
    ]);
    server.resolve({ ...c, status: "given" });
    await done;
  });
  it("копии в других вишлистах — в тексте тоста", async () => {
    const observer = new MutationObserver(
      queryClient,
      markGivenMutation(queryClient),
    );
    const given = { at: "2026-11-28T10:00:00.000Z" };
    request.mockResolvedValueOnce({
      ...a,
      status: "given",
      alsoGiven: [{ id: "a2", wishlistId: "wl_ny" }],
    });
    await observer.mutate({ id: "a", given });
    expect(toast.mock.calls.at(-1)?.[0]).toBe(
      "Перенесено в «Подарили» — здесь и в «Новый год»",
    );
    request.mockResolvedValueOnce({ ...a, status: "given", alsoGiven: [] });
    await observer.mutate({ id: "a", given });
    expect(toast.mock.calls.at(-1)?.[0]).toBe("Перенесено в «Подарили»");
    request.mockResolvedValueOnce({
      ...a,
      status: "given",
      alsoGiven: [
        { id: "a2", wishlistId: "wl_ny" },
        { id: "a3", wishlistId: "wl_home" },
      ],
    });
    await observer.mutate({ id: "a", given });
    expect(toast.mock.calls.at(-1)?.[0]).toBe(
      "Перенесено в «Подарили» — здесь и ещё в 2 вишлистах",
    );
  });
});

describe("«Мне это подарили» и копии (WL09)", () => {
  it("тост: 0 / 1 / 2 копии", () => {
    expect(givenToastText([])).toBe("Перенесено в «Подарили»");
    expect(givenToastText(["Новый год"])).toBe(
      "Перенесено в «Подарили» — здесь и в «Новый год»",
    );
    expect(givenToastText([undefined])).toBe(
      "Перенесено в «Подарили» — здесь и ещё в одном вишлисте",
    );
    expect(givenToastText(["Новый год", "Свадьба"])).toBe(
      "Перенесено в «Подарили» — здесь и ещё в 2 вишлистах",
    );
  });

  it("подпись в шторке «Тебе это подарили?»: 0 / 1 / 2 копии", () => {
    expect(givenCopiesCaption([])).toBeUndefined();
    expect(givenCopiesCaption(["Новый год"])).toBe("Отметим и в «Новый год»");
    expect(givenCopiesCaption(["Новый год", "Свадьба"])).toBe(
      "Отметим и ещё в 2 вишлистах",
    );
  });
});
