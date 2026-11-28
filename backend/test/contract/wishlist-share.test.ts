import type { Product } from "@swipeit/core/api/catalog/types";
import type {
  CopyItemResponse,
  ExternalWishlist,
  FriendWishlistsResponse,
  GuestWishlist,
  MyReservation,
  OpenedWishlist,
  Reservation,
  ReservationsView,
  SwipeResponse,
  Wishlist,
  WishlistsResponse,
} from "@swipeit/core/api/wishlist/types";
import { type ApiError, isApiError } from "@swipeit/core/errors";
import { WISHLIST_ERRORS } from "@swipeit/core/logic/wishlists";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type ApiClient, type Caller, CLIENTS, testCatalog } from "./client";

// Ссылки, гость, друзья и брони по вишлисту (spec-multi-wishlists L06,
// §3.5, §4.7, §5.2). Один сценарий на моке и сервере. Ссылка у сервера —
// короткая (/s/<код>, GET /share/:code), у мока — снимок ?d= (POST
// /external-wishlists): гость открывает её так, как это делает его режим.

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (isApiError(error) ? (error as ApiError) : null),
  );

type Shared = { code?: string; url: string };

// Что гость увидел по ссылке — одинаково для обоих режимов.
type Opened = {
  // Путь «вернуться к вишлисту» в «Я дарю» и «Открывал по ссылке».
  back: string;
  items: Array<{ key: string }>;
  listName?: string;
  // share для /reservations: код ссылки или id снимка.
  share: string;
};

describe.each(CLIENTS)("вишлист по ссылке — %s", (_name, create) => {
  let api: ApiClient;
  let products: readonly Product[];
  beforeEach(async () => {
    api = await create();
    ({ products } = await testCatalog());
  });
  afterEach(() => api.close());

  const productId = (index: number) => products[index]?.id ?? "";

  const person = async (patch?: Record<string, unknown>) => {
    const { caller } = await api.newUser();
    if (patch) await api.call(caller, "PATCH", "/me", patch);
    return caller;
  };

  const like = async (who: Caller, index: number, wishlistId?: string) =>
    (
      await api.call<SwipeResponse>(who, "POST", "/swipes", {
        productId: productId(index),
        decision: "like",
        context: { kind: "self" },
        ...(wishlistId ? { wishlistId } : {}),
      })
    ).wishlistItemId ?? "";

  // Дана: 5 «Хочу» в «Общем» (отправка открыта) и «День рождения» с двумя
  // своими подарками и копией первого из «Общего».
  const dana = async () => {
    const owner = await person({ name: "Дана", birthday: "12-05" });
    const commonIds: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      commonIds.push(await like(owner, index));
    }
    const birthday = await api.call<Wishlist>(owner, "POST", "/wishlists", {
      name: "День рождения",
      occasion: { kind: "birthday" },
    });
    await like(owner, 5, birthday.id);
    await like(owner, 6, birthday.id);
    const { lists } = await api.call<WishlistsResponse>(
      owner,
      "GET",
      "/wishlists",
    );
    const common = lists.find((list) => list.isDefault)?.id ?? "";
    return { owner, birthday, common, commonIds };
  };

  const share = (owner: Caller, wishlistId?: string) =>
    api.call<Shared>(
      owner,
      "POST",
      "/wishlist/share",
      wishlistId ? { wishlistId } : {},
    );

  const open = async (
    guest: Caller | null,
    shared: Shared,
  ): Promise<Opened> => {
    if (api.kind === "server") {
      const { wishlist } = await api.call<{ wishlist: GuestWishlist }>(
        guest,
        "GET",
        `/share/${shared.code}`,
      );
      return {
        back: `/s/${shared.code}`,
        items: wishlist.items,
        ...(wishlist.list?.showName ? { listName: wishlist.list.name } : {}),
        share: shared.code ?? "",
      };
    }
    // Снимок из «/w/?d=…» как есть: в кодировке lz-string есть «+», а
    // URLSearchParams превратил бы его в пробел.
    const encoded = shared.url.slice(shared.url.indexOf("?d=") + 3);
    const external = await api.call<ExternalWishlist>(
      guest,
      "POST",
      "/external-wishlists",
      { encoded },
    );
    return {
      back: shared.url,
      items: external.items,
      ...(external.meta.listName ? { listName: external.meta.listName } : {}),
      share: external.id,
    };
  };

  const reservations = (who: Caller, ownerId: string, shareKey?: string) =>
    api.call<ReservationsView>(who, "GET", "/reservations", undefined, {
      ownerId,
      ...(shareKey ? { share: shareKey } : {}),
    });

  const reserve = (
    who: Caller,
    ownerId: string,
    itemKey: string,
    shareKey?: string,
  ) =>
    api.call<Reservation>(who, "POST", "/reservations", {
      ownerId,
      itemKey,
      ...(shareKey ? { share: shareKey } : {}),
    });

  const keysOf = (view: ReservationsView) =>
    view.role === "guest" ? view.items.map((item) => item.itemKey) : [];

  // Гость с профилем, но без имени: открыв ссылку, он не становится другом
  // владельцу (на сервере дружба — только посетителю с именем). Имя он
  // вписывает потом — как в форме брони.
  const guestOpens = async (shared: Shared) => {
    const guest = await person();
    const opened = await open(guest, shared);
    await api.call(guest, "PATCH", "/me", { name: "Гость" });
    return { guest, opened };
  };

  it("гость ссылки «День рождения» видит только его желания и его брони; название — в виде гостя", async () => {
    const { owner, birthday } = await dana();
    const friend = await person({ name: "Нурай" });
    await api.befriend(friend, owner);
    // Друг бронирует по подарку в каждом вишлисте.
    await reserve(friend, owner.id, productId(0));
    await reserve(friend, owner.id, productId(5));

    const { guest, opened } = await guestOpens(await share(owner, birthday.id));
    expect(opened.items.map((item) => item.key)).toEqual([
      productId(6),
      productId(5),
    ]);
    expect(opened.listName).toBe("День рождения");
    // Бронь «Общего» гостю «Дня рождения» не видна.
    expect(keysOf(await reservations(guest, owner.id, opened.share))).toEqual([
      productId(5),
    ]);
  });

  it("«Общий» гостю — без названия; повторная отправка — та же ссылка", async () => {
    const { owner, common } = await dana();
    const first = await share(owner, common);
    expect(await share(owner, common)).toEqual(first);
    // Без wishlistId (старый клиент) — тоже «Общий».
    expect(await share(owner)).toEqual(first);
    const { opened } = await guestOpens(first);
    expect(opened.items).toHaveLength(5);
    expect(opened).not.toHaveProperty("listName");
  });

  it("бронь чужого ключа по ссылке — NOT_FOUND «Такого желания нет»; свой ключ — бронируется", async () => {
    const { owner, birthday } = await dana();
    const { guest, opened } = await guestOpens(await share(owner, birthday.id));
    expect(
      await failure(reserve(guest, owner.id, productId(0), opened.share)),
    ).toMatchObject({ code: "NOT_FOUND", message: "Такого желания нет" });
    const made = await reserve(guest, owner.id, productId(5), opened.share);
    expect(made.itemKey).toBe(productId(5));
  });

  it("подарок в «Общем» и «Дне рождения» — одна бронь: гость «Дня рождения» видит её занятой", async () => {
    const { owner, birthday, commonIds } = await dana();
    await api.call<CopyItemResponse>(
      owner,
      "POST",
      `/wishlist/items/${commonIds[0]}/copy`,
      { wishlistId: birthday.id },
    );
    const friend = await person({ name: "Нурай" });
    await api.befriend(friend, owner);
    const made = await reserve(friend, owner.id, productId(0));

    const { guest, opened } = await guestOpens(await share(owner, birthday.id));
    expect(opened.items.map((item) => item.key)).toContain(productId(0));
    const view = await reservations(guest, owner.id, opened.share);
    expect(view).toEqual({
      role: "guest",
      items: [
        { id: made.id, itemKey: productId(0), mine: false, closed: false },
      ],
    });
    expect(
      await failure(reserve(guest, owner.id, productId(0), opened.share)),
    ).toMatchObject({ code: "CONFLICT" });
  });

  it("ссылка удалённого вишлиста — NOT_FOUND с причиной WISHLIST_DELETED; «Общий» по старой ссылке работает", async () => {
    const { owner, birthday, common } = await dana();
    const birthdayLink = await share(owner, birthday.id);
    const commonLink = await share(owner, common);
    await api.call(owner, "DELETE", `/wishlists/${birthday.id}`);
    const guest = await person();
    expect(await failure(open(guest, birthdayLink))).toMatchObject({
      code: "NOT_FOUND",
      reason: "WISHLIST_DELETED",
      message: WISHLIST_ERRORS.deleted,
    });
    // Ссылка «Общего» работает. Желания удалённого переехали в «Общий»:
    // живая ссылка сервера их видит, снимок мока — какой был при отправке.
    expect((await open(guest, commonLink)).items).toHaveLength(
      api.kind === "server" ? 7 : 5,
    );
  });

  it("пустой вишлист не отправить — VALIDATION; чужой — NOT_FOUND", async () => {
    const { owner } = await dana();
    const empty = await api.call<Wishlist>(owner, "POST", "/wishlists", {
      name: "Пусто",
    });
    expect(await failure(share(owner, empty.id))).toMatchObject({
      code: "VALIDATION",
      message: WISHLIST_ERRORS.empty,
    });
    const other = await person({ name: "Чужой" });
    const theirs = await api.call<Wishlist>(other, "POST", "/wishlists", {
      name: "Его",
    });
    expect(await failure(share(owner, theirs.id))).toMatchObject({
      code: "NOT_FOUND",
      message: WISHLIST_ERRORS.notFound,
    });
  });

  it("друг видит только непустые вишлисты, первым — с ближайшей датой; пустой, чужой и не-другу — NOT_FOUND", async () => {
    const { owner, birthday, common } = await dana();
    const empty = await api.call<Wishlist>(owner, "POST", "/wishlists", {
      name: "Для себя",
    });
    const friend = await person({ name: "Нурай" });
    await api.befriend(friend, owner);

    const view = await api.call<FriendWishlistsResponse>(
      friend,
      "GET",
      `/users/${owner.id}/wishlists`,
    );
    expect(view.lists).toEqual([
      expect.objectContaining({
        id: common,
        isDefault: true,
        activeCount: 5,
      }),
      expect.objectContaining({
        id: birthday.id,
        name: "День рождения",
        isDefault: false,
        activeCount: 2,
        occasion: { kind: "birthday", date: "2026-12-05" },
      }),
    ]);
    expect(JSON.stringify(view)).not.toContain("Для себя");
    // День рождения 5 декабря — ближайшая дата.
    expect(view.openId).toBe(birthday.id);
    const first = await api.call<GuestWishlist>(
      friend,
      "GET",
      `/users/${owner.id}/wishlist`,
    );
    expect(first.list).toEqual({
      id: birthday.id,
      name: "День рождения",
      showName: true,
    });
    const main = await api.call<GuestWishlist>(
      friend,
      "GET",
      `/users/${owner.id}/wishlist`,
      undefined,
      { list: common },
    );
    expect(main.items).toHaveLength(5);
    expect(main.list).toMatchObject({ id: common, showName: false });

    const stranger = await person({ name: "Чужой" });
    const theirs = await api.call<Wishlist>(stranger, "POST", "/wishlists", {
      name: "Его",
    });
    for (const list of [empty.id, theirs.id]) {
      expect(
        await failure(
          api.call(friend, "GET", `/users/${owner.id}/wishlist`, undefined, {
            list,
          }),
        ),
      ).toMatchObject({ code: "NOT_FOUND", message: WISHLIST_ERRORS.notFound });
    }
    expect(
      await failure(api.call(stranger, "GET", `/users/${owner.id}/wishlists`)),
    ).toMatchObject({ code: "NOT_FOUND" });
  });

  it("«Открывал по ссылке» и «Я дарю» — с названием и путём к ссылке; вишлист удалили — «удалён», без пути", async () => {
    const { owner, birthday } = await dana();
    const shared = await share(owner, birthday.id);
    const { guest, opened } = await guestOpens(shared);
    await reserve(guest, owner.id, productId(5), opened.share);

    const [row] = await api.call<OpenedWishlist[]>(
      guest,
      "GET",
      "/me/opened-wishlists",
    );
    expect(row).toMatchObject({
      owner: { userId: owner.id, name: "Дана" },
      listName: "День рождения",
      url: opened.back,
    });
    expect(row).not.toHaveProperty("deleted");
    const [mine] = await api.call<MyReservation[]>(
      guest,
      "GET",
      "/me/reservations",
    );
    expect(mine).toMatchObject({
      byLink: true,
      itemKey: productId(5),
      wishlistUrl: opened.back,
      occasion: { kind: "birthday", date: "2026-12-05" },
    });

    await api.call(owner, "DELETE", `/wishlists/${birthday.id}`);
    const [gone] = await api.call<OpenedWishlist[]>(
      guest,
      "GET",
      "/me/opened-wishlists",
    );
    expect(gone).toMatchObject({ deleted: true, owner: { userId: owner.id } });
    expect(gone).not.toHaveProperty("listName");
    // Бронь жива (желание — в «Общем»), но ссылки на удалённый вишлист нет.
    const [still] = await api.call<MyReservation[]>(
      guest,
      "GET",
      "/me/reservations",
    );
    expect(still).toMatchObject({ byLink: true, itemKey: productId(5) });
    expect(still).not.toHaveProperty("wishlistUrl");
  });

  it("«Я дарю»: вишлист строки — только тот, что можно открыть; не-друг по ссылке «Дня рождения» не узнаёт другие", async () => {
    const { owner, birthday, common } = await dana();
    const secret = await api.call<Wishlist>(owner, "POST", "/wishlists", {
      name: "Сюрприз себе",
      occasion: { kind: "march_8" },
    });
    await like(owner, 7, secret.id);
    const movingId = await like(owner, 8, birthday.id);
    const shared = await share(owner, birthday.id);
    const { guest, opened } = await guestOpens(shared);
    await reserve(guest, owner.id, productId(5), opened.share);
    await reserve(guest, owner.id, productId(8), opened.share);
    const mineOf = (who: Caller) =>
      api.call<MyReservation[]>(who, "GET", "/me/reservations");
    const rowOf = (rows: MyReservation[], index: number) =>
      rows.find((row) => row.itemKey === productId(index));

    const before = await mineOf(guest);
    for (const index of [5, 8]) {
      expect(rowOf(before, index)).toMatchObject({
        byLink: true,
        wishlistId: birthday.id,
        listName: "День рождения",
      });
    }

    // Подарок переехал в «Сюрприз себе»: его название и id гостю не уходят.
    // Сервер смотрит живой вишлист — строки без вишлиста; мок — снимок
    // ссылки, где подарок ещё есть: тот же «День рождения».
    await api.call(owner, "POST", `/wishlist/items/${movingId}/move`, {
      wishlistId: secret.id,
    });
    const after = await mineOf(guest);
    expect(JSON.stringify(after)).not.toContain("Сюрприз себе");
    expect(JSON.stringify(after)).not.toContain(secret.id);
    expect(JSON.stringify(after)).not.toContain(common);
    // И повода «Сюрприза себе» тоже: он — содержимое чужого гостю вишлиста.
    expect(JSON.stringify(after)).not.toContain("march_8");
    expect([undefined, birthday.id]).toContain(rowOf(after, 8)?.wishlistId);

    // Друг без ссылки — непустой вишлист с этим подарком; у «Общего» —
    // id без названия.
    const friend = await person({ name: "Нурай" });
    await api.befriend(friend, owner);
    for (const index of [0, 6, 7]) {
      await reserve(friend, owner.id, productId(index));
    }
    const rows = await mineOf(friend);
    expect(rowOf(rows, 6)).toMatchObject({
      wishlistId: birthday.id,
      listName: "День рождения",
    });
    expect(rowOf(rows, 7)).toMatchObject({
      wishlistId: secret.id,
      listName: "Сюрприз себе",
      occasion: { kind: "march_8" },
    });
    expect(rowOf(rows, 0)).toMatchObject({ wishlistId: common });
    expect(rowOf(rows, 0)).not.toHaveProperty("listName");
    for (const row of rows) expect(row).not.toHaveProperty("wishlistUrl");
  });
});
