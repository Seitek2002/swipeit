import type { Product } from "@swipeit/core/api/catalog/types";
import type {
  CopyItemResponse,
  DeleteItemResponse,
  DeleteWishlistResponse,
  GivenItemResponse,
  MoveItemResponse,
  SwipeResponse,
  Wishlist,
  WishlistItem,
  WishlistMeta,
  WishlistResponse,
  WishlistsResponse,
} from "@swipeit/core/api/wishlist/types";
import { type ApiError, isApiError } from "@swipeit/core/errors";
import {
  DEFAULT_WISHLIST_NAME,
  MAX_WISHLISTS,
  santaListGoneText,
  WISHLIST_ERRORS,
} from "@swipeit/core/logic/wishlists";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  type ApiClient,
  type Caller,
  CLIENTS,
  NOW,
  testCatalog,
} from "./client";

// Несколько вишлистов: CRUD и главный (spec-multi-wishlists L04), желания
// по вишлистам — перемещение, копия, «Подарили» по копиям (L05). Один
// сценарий на моке и на сервере.
const GIVEN_AT = "2026-11-25T10:00:00.000Z";

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (isApiError(error) ? (error as ApiError) : null),
  );

describe.each(CLIENTS)("несколько вишлистов — %s", (_name, create) => {
  let api: ApiClient;
  let me: Caller;
  let products: readonly Product[];
  beforeEach(async () => {
    api = await create();
    ({ caller: me } = await api.newUser());
    ({ products } = await testCatalog());
  });
  afterEach(() => api.close());

  const lists = (caller = me) =>
    api.call<WishlistsResponse>(caller, "GET", "/wishlists");
  const createList = (body: Record<string, unknown>, caller = me) =>
    api.call<Wishlist>(caller, "POST", "/wishlists", body);
  const wishlist = (list?: string, caller = me) =>
    api.call<WishlistResponse>(
      caller,
      "GET",
      "/wishlist",
      undefined,
      list ? { list } : undefined,
    );
  const like = async (index: number) =>
    (
      await api.call<SwipeResponse>(me, "POST", "/swipes", {
        productId: products[index]?.id,
        decision: "like",
        context: { kind: "self" },
      })
    ).wishlistItemId ?? "";

  it("новый профиль — один «Общий», он же главный; GET /wishlist отдаёт его", async () => {
    const view = await lists();
    expect(view.lists).toEqual([
      {
        id: view.activeId,
        name: DEFAULT_WISHLIST_NAME,
        isDefault: true,
        activeCount: 0,
        givenCount: 0,
        cover: [],
      },
    ]);
    const own = await wishlist();
    expect(own.wishlist).toMatchObject({
      id: view.activeId,
      name: DEFAULT_WISHLIST_NAME,
      isDefault: true,
      ownerId: me.id,
    });
  });

  it("создать и переименовать: новый — в конце ряда; «Общий» тоже переименовывается и остаётся «Общим»", async () => {
    const birthday = await createList({ name: "  День рождения  " });
    expect(birthday).toMatchObject({
      name: "День рождения",
      isDefault: false,
      ownerId: me.id,
      createdAt: new Date(NOW).toISOString(),
    });
    expect(birthday.id).toMatch(/^wl_/);
    const home = await createList({ name: "Для дома" });
    const view = await lists();
    expect(view.lists.map((list) => list.name)).toEqual([
      DEFAULT_WISHLIST_NAME,
      "День рождения",
      "Для дома",
    ]);
    // Без makeActive главный не меняется.
    expect(view.activeId).toBe(view.lists[0]?.id);

    const renamed = await api.call<Wishlist>(
      me,
      "PATCH",
      `/wishlists/${home.id}`,
      { name: "Новоселье" },
    );
    expect(renamed).toMatchObject({ id: home.id, name: "Новоселье" });
    const defaultId = view.lists[0]?.id ?? "";
    const main = await api.call<Wishlist>(
      me,
      "PATCH",
      `/wishlists/${defaultId}`,
      { name: "Всё подряд" },
    );
    expect(main).toMatchObject({ name: "Всё подряд", isDefault: true });
    expect((await lists()).lists.map((list) => list.name)).toEqual([
      "Всё подряд",
      "День рождения",
      "Новоселье",
    ]);
    // Своё же название в другом регистре — можно.
    expect(
      (
        await api.call<Wishlist>(me, "PATCH", `/wishlists/${home.id}`, {
          name: "НОВОСЕЛЬЕ",
        })
      ).name,
    ).toBe("НОВОСЕЛЬЕ");
  });

  it("повтор названия без учёта регистра и пробелов — VALIDATION; пустое и 41 символ — VALIDATION", async () => {
    const first = await createList({ name: "Новый год" });
    const twin = await failure(createList({ name: " новый ГОД " }));
    expect(twin).toMatchObject({
      code: "VALIDATION",
      message: WISHLIST_ERRORS.nameTaken,
    });
    const other = await createList({ name: "8 Марта" });
    const rename = await failure(
      api.call(me, "PATCH", `/wishlists/${other.id}`, { name: "НОВЫЙ год" }),
    );
    expect(rename).toMatchObject({ code: "VALIDATION" });
    // «Общий» тоже занят как название.
    expect(
      await failure(createList({ name: DEFAULT_WISHLIST_NAME.toUpperCase() })),
    ).toMatchObject({
      code: "VALIDATION",
    });
    expect(await failure(createList({ name: "   " }))).toMatchObject({
      code: "VALIDATION",
      message: "Назови вишлист",
    });
    expect(await failure(createList({ name: "я".repeat(41) }))).toMatchObject({
      code: "VALIDATION",
    });
    expect((await lists()).lists.map((list) => list.id)).toContain(first.id);
  });

  it(`до ${MAX_WISHLISTS} вишлистов: ${MAX_WISHLISTS + 1}-й — VALIDATION «Можно до ${MAX_WISHLISTS} вишлистов»`, async () => {
    for (let index = 1; index < MAX_WISHLISTS; index += 1) {
      await createList({ name: `Вишлист ${index}` });
    }
    expect((await lists()).lists).toHaveLength(MAX_WISHLISTS);
    expect(await failure(createList({ name: "Лишний" }))).toMatchObject({
      code: "VALIDATION",
      message: WISHLIST_ERRORS.limit,
    });
  });

  it("«Общий» не удаляется — FORBIDDEN", async () => {
    const { lists: [main] = [] } = await lists();
    expect(
      await failure(api.call(me, "DELETE", `/wishlists/${main?.id}`)),
    ).toMatchObject({
      code: "FORBIDDEN",
      message: WISHLIST_ERRORS.keepDefault,
    });
    expect((await lists()).lists).toHaveLength(1);
  });

  it("чужой и несуществующий вишлист — NOT_FOUND «Вишлист не найден»", async () => {
    const { caller: other } = await api.newUser();
    const theirs = await createList({ name: "Секрет" }, other);
    const notFound = {
      code: "NOT_FOUND",
      message: WISHLIST_ERRORS.notFound,
    };
    // По очереди: запрос уходит, только когда до него дошли.
    for (const request of [
      () => api.call(me, "PATCH", `/wishlists/${theirs.id}`, { name: "Моё" }),
      () => api.call(me, "DELETE", `/wishlists/${theirs.id}`),
      () => api.call(me, "POST", `/wishlists/${theirs.id}/activate`),
      () => wishlist(theirs.id),
      () =>
        api.call(me, "PATCH", "/wishlist/meta", {
          wishlistId: theirs.id,
          message: "Чужое",
        }),
      () => api.call(me, "POST", "/wishlists/wl_nope/activate"),
    ]) {
      expect(await failure(request())).toMatchObject(notFound);
    }
    // Чужой вишлист не тронут.
    expect((await lists(other)).lists.map((list) => list.name)).toEqual([
      DEFAULT_WISHLIST_NAME,
      "Секрет",
    ]);
  });

  it("activate меняет activeId; «Хочу» летит в главный; GET /wishlist без list — главный", async () => {
    const birthday = await createList({ name: "День рождения" });
    const activated = await api.call<WishlistsResponse>(
      me,
      "POST",
      `/wishlists/${birthday.id}/activate`,
    );
    expect(activated.activeId).toBe(birthday.id);
    expect((await lists()).activeId).toBe(birthday.id);

    const itemId = await like(0);
    const main = await wishlist();
    expect(main.wishlist?.id).toBe(birthday.id);
    expect(main.items.map((item) => item.id)).toEqual([itemId]);
    expect(main.items[0]?.wishlistId).toBe(birthday.id);
    const defaultId = activated.lists[0]?.id ?? "";
    expect((await wishlist(defaultId)).items).toEqual([]);
    const row = (await lists()).lists.find((list) => list.id === birthday.id);
    expect(row).toMatchObject({
      activeCount: 1,
      givenCount: 0,
      cover: [{ productId: products[0]?.id }],
    });
    // wishCount — по человеку.
    expect((await wishlist(defaultId)).wishCount).toBe(1);
  });

  it("создать с makeActive — сразу главный", async () => {
    const created = await createList({ name: "Новый год", makeActive: true });
    expect((await lists()).activeId).toBe(created.id);
  });

  it("удалили главный — главный «Общий», желания переехали в «Общий»", async () => {
    const birthday = await createList({
      name: "День рождения",
      makeActive: true,
    });
    await like(0);
    await like(1);
    const response = await api.call<DeleteWishlistResponse>(
      me,
      "DELETE",
      `/wishlists/${birthday.id}`,
    );
    expect(response).toEqual({ movedCount: 2 });
    const view = await lists();
    expect(view.lists).toHaveLength(1);
    expect(view.activeId).toBe(view.lists[0]?.id);
    const main = await wishlist();
    expect(main.wishlist?.isDefault).toBe(true);
    expect(main.items.map((item) => item.source)).toEqual([
      { kind: "product", productId: products[1]?.id },
      { kind: "product", productId: products[0]?.id },
    ]);
    expect(await failure(wishlist(birthday.id))).toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("повод, сообщение и подсказка — у каждого вишлиста свои; «Не показывать мне даже это» — у человека", async () => {
    const newYear = await createList({ name: "Новый год" });
    const march = await createList({
      name: "8 Марта",
      occasion: { kind: "march_8" },
    });
    expect(march.occasion?.kind).toBe("march_8");
    const meta = await api.call<WishlistMeta>(me, "PATCH", "/wishlist/meta", {
      wishlistId: newYear.id,
      occasion: { kind: "new_year" },
      message: "К празднику",
      hideReservationCount: true,
    });
    expect(meta).toMatchObject({
      occasion: { kind: "new_year" },
      message: "К празднику",
      hideReservationCount: true,
    });
    const ny = await wishlist(newYear.id);
    expect(ny.meta).toMatchObject({
      occasion: { kind: "new_year" },
      message: "К празднику",
      hideReservationCount: true,
    });
    expect(ny.wishlist?.occasion?.kind).toBe("new_year");
    const m8 = await wishlist(march.id);
    expect(m8.meta.occasion?.kind).toBe("march_8");
    expect(m8.meta.message).toBeUndefined();
    expect(m8.meta.hideReservationCount).toBe(true);
    // «Общий» (главный) — без повода: правка другого его не трогает.
    const main = await wishlist();
    expect(main.wishlist?.isDefault).toBe(true);
    expect(main.meta.occasion).toBeUndefined();
    // Без wishlistId — главный.
    await api.call(me, "PATCH", "/wishlist/meta", { message: "Главному" });
    expect((await wishlist()).meta.message).toBe("Главному");
    expect((await wishlist(newYear.id)).meta.message).toBe("К празднику");
    const row = (await lists()).lists.find((list) => list.id === newYear.id);
    expect(row?.occasion?.kind).toBe("new_year");
  });

  it("с одним «Общим» GET /wishlist, повод и «Хочу» — как раньше", async () => {
    const itemId = await like(2);
    await api.call(me, "PATCH", "/wishlist/meta", {
      occasion: { kind: "new_year" },
    });
    const own = await wishlist();
    expect(own.items.map((item) => item.id)).toEqual([itemId]);
    expect(own.meta.occasion?.kind).toBe("new_year");
    expect(own.wishCount).toBe(1);
    expect(own.reservationCount).toBe(0);
  });
});

describe.each(CLIENTS)(
  "несколько вишлистов выключены флагом — %s",
  (_name, create) => {
    let api: ApiClient;
    let me: Caller;
    beforeEach(async () => {
      api = await create(NOW, { multiWishlists: false });
      ({ caller: me } = await api.newUser());
    });
    afterEach(() => api.close());

    it("второй вишлист не создаётся: FORBIDDEN с причиной MULTI_WISHLISTS_OFF; «Общий» на месте", async () => {
      const error = await failure(
        api.call(me, "POST", "/wishlists", { name: "День рождения" }),
      );
      expect(error).toMatchObject({
        code: "FORBIDDEN",
        reason: "MULTI_WISHLISTS_OFF",
        message: WISHLIST_ERRORS.featureOff,
      });
      const view = await api.call<WishlistsResponse>(me, "GET", "/wishlists");
      expect(view.lists.map((list) => list.name)).toEqual([
        DEFAULT_WISHLIST_NAME,
      ]);
      expect(view.activeId).toBe(view.lists[0]?.id);
    });

    it("свой вишлист работает как раньше: повод, сообщение, GET /wishlist", async () => {
      await api.call(me, "PATCH", "/wishlist/meta", {
        occasion: { kind: "new_year" },
        message: "Привет",
      });
      const own = await api.call<WishlistResponse>(me, "GET", "/wishlist");
      expect(own.meta).toMatchObject({
        occasion: { kind: "new_year" },
        message: "Привет",
      });
      expect(own.wishlist).toMatchObject({
        name: DEFAULT_WISHLIST_NAME,
        isDefault: true,
      });
      expect(own.items).toEqual([]);
    });
  },
);

// Желания по вишлистам (spec-multi-wishlists L05): свайп в главный и в
// вишлист из меню карточки, своё желание, перемещение, копия, «Подарили» по
// всем копиям, порог по разным подаркам, фото копии.
describe.each(CLIENTS)("желания по вишлистам — %s", (_name, create) => {
  let api: ApiClient;
  let me: Caller;
  let products: readonly Product[];
  let defaultId: string;
  beforeEach(async () => {
    api = await create();
    ({ caller: me } = await api.newUser());
    ({ products } = await testCatalog());
    defaultId = (await api.call<WishlistsResponse>(me, "GET", "/wishlists"))
      .activeId;
  });
  afterEach(() => api.close());

  const lists = () => api.call<WishlistsResponse>(me, "GET", "/wishlists");
  const createList = (name: string, extra: Record<string, unknown> = {}) =>
    api.call<Wishlist>(me, "POST", "/wishlists", { name, ...extra });
  const wishlist = (list?: string) =>
    api.call<WishlistResponse>(
      me,
      "GET",
      "/wishlist",
      undefined,
      list ? { list } : undefined,
    );
  const ids = async (list?: string) =>
    (await wishlist(list)).items.map((item) => item.id);
  const swipe = (
    index: number,
    decision: "like" | "pass" | "superlike" = "like",
    wishlistId?: string,
  ) =>
    api.call<SwipeResponse>(me, "POST", "/swipes", {
      productId: products[index]?.id,
      decision,
      context: { kind: "self" },
      ...(wishlistId ? { wishlistId } : {}),
    });
  const like = async (index: number, wishlistId?: string) =>
    (await swipe(index, "like", wishlistId)).wishlistItemId ?? "";
  const move = (id: string, body: Record<string, unknown>) =>
    api.call<MoveItemResponse>(me, "POST", `/wishlist/items/${id}/move`, body);
  const copy = (id: string, wishlistId: string) =>
    api.call<CopyItemResponse>(me, "POST", `/wishlist/items/${id}/copy`, {
      wishlistId,
    });
  const addCustom = (body: Record<string, unknown>) =>
    api.call<WishlistItem>(me, "POST", "/wishlist/items", body);
  const given = (id: string) =>
    api.call<GivenItemResponse>(me, "POST", `/wishlist/items/${id}/given`, {
      at: GIVEN_AT,
    });

  it("«Хочу» — в главный; с wishlistId — в тот вишлист, главный не меняется", async () => {
    const birthday = await createList("День рождения");
    const first = await swipe(0);
    expect(first.wishlistId).toBe(defaultId);
    const second = await swipe(1, "superlike", birthday.id);
    expect(second).toMatchObject({ wishlistId: birthday.id, wishCount: 2 });
    expect((await lists()).activeId).toBe(defaultId);
    expect(await ids()).toEqual([first.wishlistItemId]);
    const there = await wishlist(birthday.id);
    expect(there.items).toMatchObject([
      {
        id: second.wishlistItemId,
        priority: "top",
        wishlistId: birthday.id,
        order: 0,
      },
    ]);
    // Чужой вишлист — NOT_FOUND, свайп не записан.
    const { caller: other } = await api.newUser();
    const theirs = await api.call<Wishlist>(other, "POST", "/wishlists", {
      name: "Чужой",
    });
    expect(await failure(swipe(2, "like", theirs.id))).toMatchObject({
      code: "NOT_FOUND",
      message: WISHLIST_ERRORS.notFound,
    });
    // wishlistId — только в своей ленте.
    expect(
      await failure(
        api.call(me, "POST", "/swipes", {
          productId: products[2]?.id,
          decision: "like",
          context: { kind: "pick", requestId: "pr_1" },
          wishlistId: birthday.id,
        }),
      ),
    ).toMatchObject({ code: "VALIDATION" });
  });

  it("«Вернуть» и «Мимо» убирают «Хочу» из того вишлиста, куда оно легло", async () => {
    const birthday = await createList("День рождения");
    const inDefault = await like(0);
    // Тот же товар уже лежит копией в «Общем» — он остаётся.
    await copy(inDefault, birthday.id);
    await like(1, birthday.id);
    expect((await wishlist(birthday.id)).items).toHaveLength(2);
    await api.call(me, "POST", "/swipes/undo", { context: { kind: "self" } });
    expect(
      (await wishlist(birthday.id)).items.map((item) => item.source),
    ).toEqual([{ kind: "product", productId: products[0]?.id }]);
    expect(await ids()).toEqual([inDefault]);

    // «Мимо» после «Хочу» в «День рождения» — убирает оттуда, а копию того
    // же товара в «Общем» не трогает.
    await like(2, birthday.id);
    await copy((await wishlist(birthday.id)).items[0]?.id ?? "", defaultId);
    expect((await ids()).length).toBe(2);
    await swipe(2, "pass");
    expect(
      (await wishlist(birthday.id)).items.map((item) => item.source),
    ).toEqual([{ kind: "product", productId: products[0]?.id }]);
    expect((await wishlist()).items.map((item) => item.source)).toEqual([
      { kind: "product", productId: products[2]?.id },
      { kind: "product", productId: products[0]?.id },
    ]);
  });

  it("своё желание — в вишлист из тела; новые первыми у каждого вишлиста свои", async () => {
    const home = await createList("Для дома");
    const a = await like(0);
    const lamp = await addCustom({ title: "Лампа", wishlistId: home.id });
    expect(lamp).toMatchObject({ wishlistId: home.id, order: 0 });
    const plaid = await addCustom({ title: "Плед", wishlistId: home.id });
    expect(plaid.order).toBe(-1);
    expect(await ids(home.id)).toEqual([plaid.id, lamp.id]);
    // Без wishlistId — главный.
    const book = await addCustom({ title: "Книга" });
    expect(book.wishlistId).toBe(defaultId);
    expect(await ids()).toEqual([book.id, a]);
  });

  it("ручной порядок — свой у вишлиста, другие не трогает", async () => {
    const home = await createList("Для дома");
    const a = await like(0);
    const b = await like(1);
    const c = await like(2, home.id);
    const d = await like(3, home.id);
    await api.call(me, "POST", "/wishlist/reorder", {
      wishlistId: home.id,
      ids: [c, d],
    });
    expect(await ids(home.id)).toEqual([c, d]);
    expect(await ids()).toEqual([b, a]);
    // Без wishlistId — главный.
    await api.call(me, "POST", "/wishlist/reorder", { ids: [a, b] });
    expect(await ids()).toEqual([a, b]);
    expect(await ids(home.id)).toEqual([c, d]);
  });

  it("копия: новая строка наверху с заметкой и «Очень хочу»; повтор — alreadyThere", async () => {
    const newYear = await createList("Новый год");
    const top = await like(5, newYear.id);
    const id = await like(0);
    await api.call(me, "PATCH", `/wishlist/items/${id}`, {
      priority: "top",
      note: "чёрные",
      variantChoice: { Цвет: "чёрный" },
    });
    const copied = await copy(id, newYear.id);
    expect(copied.alreadyThere).toBe(false);
    expect(copied.item.id).not.toBe(id);
    expect(copied.item).toMatchObject({
      wishlistId: newYear.id,
      status: "active",
      priority: "top",
      note: "чёрные",
      variantChoice: { Цвет: "чёрный" },
      source: { kind: "product", productId: products[0]?.id },
    });
    expect(await ids(newYear.id)).toEqual([copied.item.id, top]);
    // Оригинал на месте.
    expect(await ids()).toEqual([id]);
    // Повтор — та же строка, ничего не меняется.
    const again = await copy(id, newYear.id);
    expect(again).toMatchObject({
      alreadyThere: true,
      item: { id: copied.item.id },
    });
    expect(await ids(newYear.id)).toHaveLength(2);
    // Копия в свой же вишлист — тоже «уже есть».
    expect((await copy(id, defaultId)).alreadyThere).toBe(true);
    // Правка копии оригинал не трогает.
    await api.call(me, "PATCH", `/wishlist/items/${copied.item.id}`, {
      note: "",
    });
    expect((await wishlist()).items[0]?.note).toBe("чёрные");
    // Копия своего желания несёт originId — у копии копии тот же.
    const custom = await addCustom({ title: "Свитер" });
    const customCopy = await copy(custom.id, newYear.id);
    expect(customCopy.item.originId).toBe(custom.id);
    const home = await createList("Для дома");
    expect((await copy(customCopy.item.id, home.id)).item.originId).toBe(
      custom.id,
    );
    // Оригинал уже в «Для дома» по ключу — повтор не плодит строк.
    expect((await copy(custom.id, home.id)).alreadyThere).toBe(true);
  });

  it("перемещение: та же строка наверху цели; с order — на прежнее место", async () => {
    const birthday = await createList("День рождения");
    const b1 = await like(5, birthday.id);
    const a = await like(0);
    const b = await like(1);
    const c = await like(2);
    await api.call(me, "PATCH", `/wishlist/items/${b}`, { note: "M" });
    const moved = await move(b, { wishlistId: birthday.id });
    expect(moved).toMatchObject({
      merged: false,
      from: { wishlistId: defaultId, order: -1 },
      item: { id: b, wishlistId: birthday.id, note: "M", status: "active" },
    });
    expect(await ids(birthday.id)).toEqual([b, b1]);
    expect(await ids()).toEqual([c, a]);
    // «Отменить»: назад с прежним order — на то же место.
    const back = await move(b, moved.from);
    expect(back.item).toMatchObject({ id: b, wishlistId: defaultId });
    expect(await ids()).toEqual([c, b, a]);
    expect(await ids(birthday.id)).toEqual([b1]);
    // Уже там — ничего не меняется.
    const stay = await move(b, { wishlistId: defaultId });
    expect(stay).toMatchObject({ merged: false, item: { id: b } });
    expect(await ids()).toEqual([c, b, a]);
    // Чужой вишлист — NOT_FOUND.
    expect(await failure(move(b, { wishlistId: "wl_nope" }))).toMatchObject({
      code: "NOT_FOUND",
      message: WISHLIST_ERRORS.notFound,
    });
  });

  it("перемещение туда, где подарок уже есть, — слияние: остаётся строка цели", async () => {
    const newYear = await createList("Новый год");
    const id = await like(0);
    const target = (await copy(id, newYear.id)).item;
    // У перемещаемой — «Очень хочу» и заметка, у цели — пусто.
    await api.call(me, "PATCH", `/wishlist/items/${id}`, {
      priority: "top",
      note: "белые",
    });
    const merged = await move(id, { wishlistId: newYear.id });
    expect(merged).toMatchObject({
      merged: true,
      from: { wishlistId: defaultId },
      item: { id: target.id, priority: "top", note: "белые" },
    });
    expect(await ids()).toEqual([]);
    expect(await ids(newYear.id)).toEqual([target.id]);
    expect((await wishlist()).wishCount).toBe(1);
  });

  it("«Мне это подарили» на одной копии — обе в «Подарили»; undo возвращает обе", async () => {
    const newYear = await createList("Новый год");
    const giver = (await api.newUser()).caller;
    await api.call(giver, "PATCH", "/me", { name: "Нурай" });
    await api.befriend(giver, me);
    const other = await like(1);
    const id = await like(0);
    const copyId = (await copy(id, newYear.id)).item.id;
    await api.call(giver, "POST", "/reservations", {
      ownerId: me.id,
      itemKey: products[0]?.id,
    });
    expect((await wishlist()).reservationCount).toBe(1);
    expect((await wishlist(newYear.id)).reservationCount).toBe(1);

    const marked = await given(id);
    expect(marked).toMatchObject({
      id,
      status: "given",
      alsoGiven: [{ id: copyId, wishlistId: newYear.id }],
    });
    expect(
      (await wishlist()).items.map((item) => [item.id, item.status]),
    ).toEqual([
      [id, "given"],
      [other, "active"],
    ]);
    expect((await wishlist(newYear.id)).items).toMatchObject([
      { id: copyId, status: "given", given: { at: GIVEN_AT } },
    ]);
    expect((await wishlist()).wishCount).toBe(1);
    expect((await wishlist(newYear.id)).reservationCount).toBe(0);

    await api.call(me, "POST", `/wishlist/items/${id}/restore`, {
      undo: true,
    });
    expect(await ids()).toEqual([id, other]);
    expect((await wishlist()).items[0]?.status).toBe("active");
    expect((await wishlist(newYear.id)).items).toMatchObject([
      { id: copyId, status: "active" },
    ]);
    // Бронь снова открыта — её видно в обоих вишлистах.
    expect((await wishlist()).reservationCount).toBe(1);
    expect((await wishlist(newYear.id)).reservationCount).toBe(1);
    expect((await wishlist()).wishCount).toBe(2);
  });

  it("«Вернуть» без undo — только эта строка, наверх своего вишлиста", async () => {
    const newYear = await createList("Новый год");
    const id = await like(0);
    const top = await like(1, newYear.id);
    const copyId = (await copy(id, newYear.id)).item.id;
    await given(copyId);
    const restored = await api.call<WishlistItem>(
      me,
      "POST",
      `/wishlist/items/${copyId}/restore`,
    );
    expect(restored).toMatchObject({ id: copyId, status: "active" });
    expect(await ids(newYear.id)).toEqual([copyId, top]);
    expect((await wishlist()).items).toMatchObject([{ id, status: "given" }]);
    // Тот же подарок снова попал в вишлист, пока строка была в «Подарили»:
    // «Вернуть» оставляет живую, подаренную убирает.
    await given(copyId);
    const again = (await copy(id, newYear.id)).item.id;
    const back = await api.call<WishlistItem>(
      me,
      "POST",
      `/wishlist/items/${copyId}/restore`,
    );
    expect(back.id).toBe(again);
    expect((await wishlist(newYear.id)).items.map((item) => item.id)).toEqual([
      again,
      top,
    ]);
  });

  it("«Отменить» удаление — в тот же вишлист; двойник там — остаётся новое", async () => {
    const home = await createList("Для дома");
    const a = await like(0, home.id);
    const b = await like(1, home.id);
    const removed = await api.call<WishlistItem>(
      me,
      "DELETE",
      `/wishlist/items/${a}`,
    );
    await api.call(me, "POST", `/wishlist/items/${a}/undelete`, removed);
    expect(await ids(home.id)).toEqual([b, a]);
    expect(await ids()).toEqual([]);

    // Пока лежало удалённым, тот же товар скопировали туда же.
    const gone = await api.call<WishlistItem>(
      me,
      "DELETE",
      `/wishlist/items/${b}`,
    );
    const other = await like(1);
    const fresh = (await copy(other, home.id)).item.id;
    const result = await api.call<WishlistItem>(
      me,
      "POST",
      `/wishlist/items/${b}/undelete`,
      gone,
    );
    expect(result.id).toBe(fresh);
    expect(await ids(home.id)).toEqual([fresh, a]);
  });

  it("3 желания + 2 копии — wishCount 3, порог не открыт", async () => {
    const newYear = await createList("Новый год");
    const a = await like(0);
    await like(1);
    const custom = await addCustom({ title: "Свитер" });
    const first = await copy(a, newYear.id);
    expect(first.alreadyThere).toBe(false);
    await copy(custom.id, newYear.id);
    const own = await wishlist();
    expect(own.wishCount).toBe(3);
    expect(own.meta.shareUnlockedAt).toBeUndefined();
    expect((await lists()).lists.map((list) => list.activeCount)).toEqual([
      3, 2,
    ]);
    // Свайп тоже отвечает разными подарками.
    const next = await swipe(2);
    expect(next).toMatchObject({ wishCount: 4, shareUnlocked: false });
  });

  it("удаление вишлиста переносит желания в «Общий» со слиянием двойников", async () => {
    const birthday = await createList("День рождения");
    const a = await like(0);
    const twin = (await copy(a, birthday.id)).item.id;
    await api.call(me, "PATCH", `/wishlist/items/${twin}`, {
      priority: "top",
      note: "к ДР",
    });
    const b = await like(1, birthday.id);
    const gift = await like(2, birthday.id);
    await given(gift);
    const response = await api.call<DeleteWishlistResponse>(
      me,
      "DELETE",
      `/wishlists/${birthday.id}`,
    );
    expect(response).toEqual({ movedCount: 3 });
    const main = await wishlist();
    // Двойник слит в строку «Общего»: «Очень хочу» и заметка от него.
    expect(
      main.items.map((item) => [item.id, item.status, item.priority]),
    ).toEqual([
      [gift, "given", "normal"],
      [b, "active", "normal"],
      [a, "active", "top"],
    ]);
    expect(main.items.find((item) => item.id === a)?.note).toBe("к ДР");
    expect(main.wishCount).toBe(2);
  });

  it("удаление копии своего желания с фото — imageOrphaned: false, последней — true", async () => {
    const newYear = await createList("Новый год");
    await api.seedUpload(me, "img_contract_1");
    const custom = await addCustom({
      title: "Свитер",
      imageKey: "img_contract_1",
    });
    const copyId = (await copy(custom.id, newYear.id)).item.id;
    const first = await api.call<DeleteItemResponse>(
      me,
      "DELETE",
      `/wishlist/items/${copyId}`,
    );
    expect(first).toMatchObject({ id: copyId, imageOrphaned: false });
    const last = await api.call<DeleteItemResponse>(
      me,
      "DELETE",
      `/wishlist/items/${custom.id}`,
    );
    expect(last).toMatchObject({ id: custom.id, imageOrphaned: true });
    // Товар — без фото, удалять нечего.
    const product = await like(0);
    expect(
      (
        await api.call<DeleteItemResponse>(
          me,
          "DELETE",
          `/wishlist/items/${product}`,
        )
      ).imageOrphaned,
    ).toBe(false);
  });

  it("с одним «Общим» move и copy — «уже здесь»: ничего не меняется", async () => {
    const id = await like(0);
    expect(await move(id, { wishlistId: defaultId })).toMatchObject({
      merged: false,
      from: { wishlistId: defaultId },
      item: { id },
    });
    expect(await copy(id, defaultId)).toMatchObject({
      alreadyThere: true,
      item: { id },
    });
    expect(await ids()).toEqual([id]);
    expect((await wishlist()).wishCount).toBe(1);
  });

  it("удалили вишлист, выбранный в Санте, — в ответе игра, отдельного тоста нет", async () => {
    await api.call(me, "PATCH", "/me", { name: "Айгерим" });
    const newYear = await createList("Новый год");
    await createList("Для дома");
    const game = await api.call<{ game: { id: string } }>(
      me,
      "POST",
      "/santa",
      {
        title: "Офис",
        budget: 2000,
        exchangeDate: "2026-12-28",
        participantIds: [],
        wishlistId: newYear.id,
      },
    );
    const toasts = () =>
      api.events().flatMap((event) => (event.type === "toast" ? [event] : []));
    const response = await api.call<DeleteWishlistResponse>(
      me,
      "DELETE",
      `/wishlists/${newYear.id}`,
    );
    // Тост удаления на клиенте говорит и про Санту (UX-аудит WL02):
    // событие-тост его бы перекрыло.
    expect(response).toEqual({
      movedCount: 0,
      santaGames: [{ id: game.game.id, title: "Офис" }],
    });
    expect(toasts()).toEqual([]);
    expect(santaListGoneText("Офис", DEFAULT_WISHLIST_NAME)).toBe(
      `Санта в игре «Офис» теперь видит «${DEFAULT_WISHLIST_NAME}»`,
    );
  });

  it("подарок, отмеченный в двух вишлистах, после удаления обоих — одна строка в «Подарили»", async () => {
    const home = await createList("Новоселье");
    const newYear = await createList("Новый год");
    const watch = await like(0, home.id);
    await copy(watch, newYear.id);
    await given(watch);
    await api.call(me, "DELETE", `/wishlists/${home.id}`);
    await api.call(me, "DELETE", `/wishlists/${newYear.id}`);
    const main = await wishlist();
    expect(main.items.map((item) => [item.source, item.status])).toEqual([
      [{ kind: "product", productId: products[0]?.id }, "given"],
    ]);
    const [row] = (await lists()).lists;
    expect(row).toMatchObject({ activeCount: 0, givenCount: 1 });
  });
});
