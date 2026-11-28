import {
  ExternalWishlistInputSchema,
  MetaPatchInputSchema,
  OccasionInputSchema,
  ReservationDeleteQuerySchema,
  ReservationsQueryInputSchema,
  ReserveInputSchema,
  ShareWishlistInputSchema,
  WishlistQueryInputSchema,
  WishlistTargetInputSchema,
} from "@swipeit/core/api/wishlist/inputs";
import { visibleMyReservations } from "@swipeit/core/logic/my-reservations";
import { occasionForOthersFrom } from "@swipeit/core/logic/occasion";
import {
  openedWishlists,
  snapshotForReservation,
} from "@swipeit/core/logic/opened-wishlists";
import {
  activeKeysOf,
  assertCanShareWishlist,
  findOwnWishlist,
  guestListName,
  pickFriendWishlist,
  reservationListOf,
  showListName,
  wishlistDeleted,
  wishlistNotFound,
} from "@swipeit/core/logic/wishlists";
import { nanoid } from "nanoid";

import { toDateKey } from "@/shared/lib/format";
import {
  decodeWishlist,
  encodeWishlist,
  sharedItemKey,
} from "@/shared/lib/share-codec";

import type {
  ExternalWishlist,
  FriendWishlistsResponse,
  GuestWishlist,
  MyReservation,
  Occasion,
  OpenedWishlist,
  Reservation,
  ReservationsView,
  Wishlist,
  WishlistItem,
  WishlistMeta,
} from "../../wishlist/types";
import { type Handler, type HandlerContext, nowIso } from "../context";
import type { Db } from "../db";
import { ApiError, notFound, validation } from "../errors";
import { normalizeOccasion } from "../occasion";
import { hashString } from "../random";
import {
  defaultListFrom,
  ensureLists,
  listItemsOf,
  listMetaOf,
  listsOf,
  resolveListOf,
} from "../wishlists";
import { parseInput, requireNamed, requireUser } from "./common";
import { itemKeyOf } from "./wishlist";

const changed = (
  ctx: HandlerContext,
  scope: Array<"reservations" | "wishlist">,
) =>
  ctx.realtime.publish({
    type: "db:changed",
    scope,
    by: ctx.userId ?? "guest",
  });

// ── Повод, отправка, подсказка ──────────────────────────────────────────

// Повод из запроса — общая схема core (BACKEND.md B07).
export { OccasionInputSchema };

// Один ключ — одно желание в гостевом виде: товар, лайкнутый заново, пока
// старая копия в «Подарили», после «Вернуть» оказался бы дважды.
const uniqueByKey = <T>(items: T[], keyOf: (item: T) => string) => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

// Желания, которые видят друзья: только активные, «Очень хочу» сверху,
// без повторов по ключу брони. Вишлист list, без него — «Общий»
// (spec-multi-wishlists: друзья, Санта и боты пока видят его).
export const guestItems = (db: Db, ownerId: string, list?: Wishlist) =>
  uniqueByKey(
    listItemsOf(
      db,
      listsOf(db, ownerId),
      ownerId,
      list ?? defaultListFrom(db, ownerId),
    )
      .filter((item) => item.status === "active")
      .sort((a, b) =>
        a.priority === b.priority
          ? a.order - b.order
          : a.priority === "top"
            ? -1
            : 1,
      ),
    itemKeyOf,
  );

// Повод вишлиста глазами других — только дата и готовый повод: своё
// название значимой даты личное (TECH_SPEC §8).
const occasionOfList = (
  db: Db,
  ownerId: string,
  list: Wishlist,
  now: number,
): Occasion | undefined =>
  occasionForOthersFrom(db.importantDates[ownerId] ?? [], list.occasion, now);

// Снимок вишлиста, которого у владельца больше нет (spec §5.2): владелец в
// этой базе (вкладки, «Локальная сеть»), а вишлиста из ссылки у него нет. У
// «Общего» и старых ссылок id нет — их не удаляют.
const isDeletedSnapshot = (db: Db, snapshot: ExternalWishlist): boolean => {
  const ownerId = snapshot.owner.userId;
  const listId = snapshot.meta.listId;
  if (!ownerId || !listId || !db.users[ownerId]) return false;
  return !listsOf(db, ownerId).some((list) => list.id === listId);
};

// PATCH /wishlist/meta — повод, сообщение, «Не показывать мне даже это».
// Повод и сообщение — вишлиста wishlistId (без него — главного),
// «Не показывать мне даже это» — человека (spec-multi-wishlists §2.1).
export const updateMeta: Handler = async (ctx, { body }) => {
  const patch = parseInput(MetaPatchInputSchema, body);
  const now = ctx.clock.now();
  const meta = await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const list = resolveListOf(
      db,
      ensureLists(db, user.id),
      user.id,
      patch.wishlistId,
    );
    const current = (db.wishlistMeta[user.id] ??= {
      ownerId: user.id,
      hideReservationCount: false,
    });
    if (patch.occasion === null) delete list.occasion;
    else if (patch.occasion) {
      list.occasion = normalizeOccasion(db, user, patch.occasion, now);
    }
    if (patch.message !== undefined) {
      const message = patch.message.trim();
      if (message) list.message = message;
      else delete list.message;
    }
    if (patch.hideReservationCount !== undefined) {
      current.hideReservationCount = patch.hideReservationCount;
    }
    return listMetaOf(db, user.id, list);
  });
  changed(ctx, ["wishlist"]);
  return meta;
};

// POST /wishlist/share { wishlistId? } — ссылка со снимком вишлиста
// (TECH_SPEC §8): только активные желания этого вишлиста, фото своих желаний
// не кладём. Без wishlistId — «Общий» (старый клиент). Название — только не
// у «Общего» (spec §3.7), id — чтобы узнать, что вишлист удалили. Путь
// относительный — адрес сайта (и basePath) добавляет клиент.
export const shareWishlist: Handler = async (ctx, { body }) => {
  const { wishlistId } = parseInput(ShareWishlistInputSchema, body ?? {});
  const db = await ctx.db.read();
  const profile = requireUser(ctx, db);
  const meta = db.wishlistMeta[profile.id];
  if (!meta?.shareUnlockedAt) {
    throw new ApiError(403, "FORBIDDEN", "Отправить можно после 5 «Хочу»");
  }
  const lists = listsOf(db, profile.id);
  const list = wishlistId
    ? findOwnWishlist(lists, wishlistId)
    : defaultListFrom(db, profile.id);
  const items = guestItems(db, profile.id, list);
  assertCanShareWishlist(items.length);
  // Имя — после проверки порога: до 5 «Хочу» спрашивать его рано.
  const user = requireNamed(profile);
  const encoded = encodeWishlist({
    owner: {
      name: user.name,
      avatarColor: user.avatarColor,
      userId: user.id,
      birthday: user.birthday,
      // «Вишлист Эрлана» у гостя (NG02) — если выбран «для него / для неё».
      gender: user.audience === "all" ? undefined : user.audience,
    },
    // У значимой даты — только дата и готовый повод: своё название и
    // dateId личные и в ссылку не попадают (TECH_SPEC §8).
    occasion: occasionOfList(db, user.id, list, ctx.clock.now()),
    message: list.message,
    listName: guestListName(list),
    listId: list.isDefault ? undefined : list.id,
    items: items.map((item) => ({
      productId:
        item.source.kind === "product" ? item.source.productId : undefined,
      key: item.source.kind === "custom" ? itemKeyOf(item) : undefined,
      custom:
        item.source.kind === "custom"
          ? {
              title: item.source.custom.title,
              priceMin: item.source.custom.priceMin,
              priceMax: item.source.custom.priceMax,
              url: item.source.custom.url,
            }
          : undefined,
      priority: item.priority,
      variantChoice: item.variantChoice,
      note: item.note,
    })),
  });
  // Вишлист ушёл друзьям — через 30–90 с боты-друзья бронируют по подарку
  // из него (TECH_SPEC §7, spec §3.6).
  ctx.realtime.publish({
    type: "trigger",
    name: "wishlist:shared",
    id: user.id,
    by: user.id,
    wishlistId: list.id,
  });
  return { url: `/w/?d=${encoded}` };
};

// POST /wishlist/given-hint/dismiss { wishlistId? } — «Скрыть» подсказку
// «Возможно, тебе подарили это» для текущего повода этого вишлиста (без
// wishlistId — главного).
export const dismissGivenHint: Handler = async (ctx, { body }) => {
  const { wishlistId } = parseInput(WishlistTargetInputSchema, body ?? {});
  await ctx.db.write((db) => {
    const user = requireUser(ctx, db);
    const list = resolveListOf(
      db,
      ensureLists(db, user.id),
      user.id,
      wishlistId,
    );
    if (list.occasion?.date) list.dismissedGivenHintFor = list.occasion.date;
  });
  changed(ctx, ["wishlist"]);
  return { ok: true };
};

const openReservations = (db: Db, ownerId: string) =>
  db.reservations.filter(
    (reservation) => reservation.ownerId === ownerId && !reservation.closedAt,
  );

// Счётчик броней и подсказка после повода — для GET /wishlist владельца:
// по желаниям и поводу открытого вишлиста (spec §2.8).
export const ownerReservationInfo = (
  db: Db,
  ownerId: string,
  now: number,
  items: readonly WishlistItem[],
  meta: WishlistMeta,
) => {
  const activeKeys = new Set(
    items.filter((item) => item.status === "active").map(itemKeyOf),
  );
  const reservedKeys = new Set(
    openReservations(db, ownerId)
      .map((reservation) => reservation.itemKey)
      .filter((key) => activeKeys.has(key)),
  );
  // Повод прошёл — брони больше не секрет: показываем, что, возможно, уже
  // подарили (DESIGN.md §8.3, P1). До даты повода брони скрыты.
  const date = meta.occasion?.date;
  const passed = Boolean(date && date < toDateKey(now));
  const givenHintIds =
    passed && meta.dismissedGivenHintFor !== date
      ? items
          .filter(
            (item) =>
              item.status === "active" && reservedKeys.has(itemKeyOf(item)),
          )
          .map((item) => item.id)
      : [];
  return {
    reservationCount: meta.hideReservationCount ? null : reservedKeys.size,
    givenHintIds,
  };
};

// ── Гостевой просмотр ───────────────────────────────────────────────────

// Путь гостевой ссылки — как в POST /wishlist/share.
const guestLinkOf = (encoded: string) => `/w/?d=${encoded}`;

// POST /external-wishlists — импорт снимка из ссылки на стороне гостя.
// Кто открыл — запоминаем для «Открывал по ссылке» (X03): профиль или гость
// без профиля по guestId (его снимки переходят к профилю, как и брони).
export const importExternalWishlist: Handler = async (ctx, { body }) => {
  const { encoded, guestId } = parseInput(ExternalWishlistInputSchema, body);
  const shared = decodeWishlist(encoded);
  if (!shared) throw new ApiError(400, "VALIDATION", "Ссылка повреждена");
  const external: ExternalWishlist = {
    id: `ew_${hashString(encoded).toString(36)}`,
    owner: shared.owner,
    meta: {
      occasion: shared.occasion,
      message: shared.message,
      // Название и id вишлиста из ссылки (spec §3.7): «Вишлист Даны —
      // День рождения».
      ...(shared.listName ? { listName: shared.listName } : {}),
      ...(shared.listId ? { listId: shared.listId } : {}),
    },
    items: shared.items.map((item) => ({
      key: sharedItemKey(item),
      productId: item.productId,
      custom: item.custom,
      priority: item.priority,
      variantChoice: item.variantChoice,
      note: item.note,
    })),
    openedAt: nowIso(ctx.clock),
    link: guestLinkOf(encoded),
  };
  const viewer = reserverId(ctx, guestId);
  await ctx.db.write((db) => {
    // Вишлист из ссылки удалили — «Этот вишлист удалили» (spec §5.2).
    if (isDeletedSnapshot(db, external)) throw wishlistDeleted();
    db.externalWishlists[external.id] = external;
    if (viewer) {
      (db.openedWishlists[viewer] ??= {})[external.id] = external.openedAt;
    }
  });
  return external;
};

// GET /me/opened-wishlists — «Открывал по ссылке» на «Друзьях» (X03).
export const getOpenedWishlists: Handler = async (ctx) => {
  const db = await ctx.db.read();
  const user = requireUser(ctx, db);
  const opened = db.openedWishlists[user.id] ?? {};
  const list: OpenedWishlist[] = openedWishlists(
    Object.entries(opened).flatMap(([id, openedAt]) => {
      const snapshot = db.externalWishlists[id];
      return snapshot ? [{ snapshot, openedAt }] : [];
    }),
    { friendIds: new Set(db.friends[user.id] ?? []), meId: user.id },
  ).map((row): OpenedWishlist => {
    // Вишлист из ссылки удалили — строка ведёт на «Этот вишлист удалили»;
    // названия нет, как у сервера: вишлиста больше нет.
    const snapshot = db.externalWishlists[row.id];
    if (!snapshot || !isDeletedSnapshot(db, snapshot)) return row;
    const gone: OpenedWishlist = { ...row, deleted: true };
    delete gone.listName;
    return gone;
  });
  return list;
};

// Вишлисты владельца, которые видят друзья (§2.10, решение владельца В1):
// с хотя бы одним желанием в «Хочу». Пустые — его личное.
const friendListsOf = (db: Db, ownerId: string) =>
  listsOf(db, ownerId).flatMap((list) => {
    const count = guestItems(db, ownerId, list).length;
    return count > 0 ? [{ list, count }] : [];
  });

// Какой вишлист друга открыть первым (§2.10): с ближайшей датой повода;
// без дат — «Общий». Даты — как их видит друг.
const friendOpenList = (
  db: Db,
  ownerId: string,
  shown: ReadonlyArray<{ list: Wishlist }>,
  now: number,
): undefined | Wishlist =>
  pickFriendWishlist(
    shown.map(({ list }) => ({
      id: list.id,
      isDefault: list.isDefault,
      occasion: occasionOfList(db, ownerId, list, now),
      list,
    })),
    toDateKey(now),
  )?.list;

// GET /users/:id/wishlist?list= — чужой вишлист: только активные желания
// этого вишлиста (TECH_SPEC §6). Без list — по правилу §2.10; чужой или
// пустой вишлист — NOT_FOUND «Вишлист не найден» («Общий» открывается и
// пустым, как раньше).
export const getUserWishlist: Handler = async (ctx, { params, query }) => {
  const { list: listId } = parseInput(WishlistQueryInputSchema, query ?? {});
  const db = await ctx.db.read();
  const owner = db.users[params.id ?? ""];
  if (!owner) throw notFound("Профиль не найден");
  const now = ctx.clock.now();
  const shown = friendListsOf(db, owner.id);
  const fallback = defaultListFrom(db, owner.id);
  let list = fallback;
  if (listId) {
    const found =
      shown.find((entry) => entry.list.id === listId)?.list ??
      (fallback.id === listId ? fallback : undefined);
    if (!found) throw wishlistNotFound();
    list = found;
  } else {
    list = friendOpenList(db, owner.id, shown, now) ?? fallback;
  }
  const occasion = occasionOfList(db, owner.id, list, now);
  const view: GuestWishlist = {
    owner: {
      // Профиль друга без имени сюда не попадает (его нет в друзьях), но
      // по прямому id — пустая строка, а не undefined.
      name: owner.name ?? "",
      avatarColor: owner.avatarColor,
      userId: owner.id,
      gender: owner.audience === "all" ? undefined : owner.audience,
    },
    meta: { occasion, message: list.message },
    items: guestItems(db, owner.id, list).map((item) => ({
      key: itemKeyOf(item),
      productId:
        item.source.kind === "product" ? item.source.productId : undefined,
      custom:
        item.source.kind === "custom"
          ? {
              title: item.source.custom.title,
              priceMin: item.source.custom.priceMin,
              priceMax: item.source.custom.priceMax,
              url: item.source.custom.url,
            }
          : undefined,
      priority: item.priority,
      variantChoice: item.variantChoice,
      note: item.note,
    })),
    // Название гостю — только если showName (у «Общего» — нет, §4.7).
    list: { id: list.id, name: list.name, showName: showListName(list) },
  };
  return view;
};

// GET /users/:id/wishlists — непустые вишлисты друга для ряда в профиле
// (§2.10, §4.9) и какой открыть первым. Только друзьям — иначе NOT_FOUND,
// как с профилем (§4.6 п. 5). Какой у друга главный — не говорим.
export const getUserWishlists: Handler = async (ctx, { params }) => {
  const db = await ctx.db.read();
  const me = requireUser(ctx, db);
  const owner = db.users[params.id ?? ""];
  if (!owner || !(db.friends[me.id] ?? []).includes(owner.id)) {
    throw notFound("Профиль не найден");
  }
  const now = ctx.clock.now();
  const shown = friendListsOf(db, owner.id);
  const response: FriendWishlistsResponse = {
    lists: shown.map(({ list, count }) => {
      const occasion = occasionOfList(db, owner.id, list, now);
      return {
        id: list.id,
        name: list.name,
        isDefault: list.isDefault,
        activeCount: count,
        ...(occasion ? { occasion } : {}),
      };
    }),
    openId: friendOpenList(db, owner.id, shown, now)?.id ?? null,
  };
  return response;
};

// ── Брони ───────────────────────────────────────────────────────────────

// Кто бронирует: пользователь вкладки или гость без профиля (его id живёт
// в localStorage гостя и приходит в запросе).
const reserverId = (ctx: HandlerContext, guestId?: string) =>
  ctx.userId ?? guestId;

// GET /reservations?ownerId — владельцу только количество (сюрприз!), гостю —
// какие желания заняты, какое из них его и что уже подарено.
// Снимок ссылки, по которому гость бронирует (share — id снимка «ew_…»):
// только снимок этого владельца.
const snapshotOfShare = (db: Db, ownerId: string, share?: string) => {
  const snapshot = share ? db.externalWishlists[share] : undefined;
  return snapshot && (snapshot.owner.userId ?? snapshot.id) === ownerId
    ? snapshot
    : undefined;
};

// Ключи, брони по которым видит гость (spec §3.5, §3.7): по снимку share —
// только его ключи. Без share не-друг, открывавший ссылки этого владельца,
// видит ключи этих снимков: списка чужих ключей гостю снимка мок не отдаёт.
// Друг и остальные (вкладки «Смотреть как») — все брони, как раньше.
const shownKeysFor = (
  db: Db,
  ownerId: string,
  viewer: string | undefined,
  share?: string,
): null | Set<string> => {
  const snapshot = snapshotOfShare(db, ownerId, share);
  if (snapshot) return new Set(snapshot.items.map((item) => item.key));
  if (!viewer || (db.friends[viewer] ?? []).includes(ownerId)) return null;
  const opened = Object.keys(db.openedWishlists[viewer] ?? {})
    .map((id) => db.externalWishlists[id])
    .filter(
      (entry): entry is ExternalWishlist =>
        Boolean(entry) && (entry?.owner.userId ?? entry?.id) === ownerId,
    );
  if (opened.length === 0) return null;
  return new Set(
    opened.flatMap((entry) => entry.items.map((item) => item.key)),
  );
};

export const getReservations: Handler = async (ctx, { query }) => {
  const { ownerId, guestId, share } = parseInput(
    ReservationsQueryInputSchema,
    query,
  );
  const db = await ctx.db.read();
  if (ctx.userId === ownerId) {
    // Владельцу — счётчик главного вишлиста, как GET /wishlist без list.
    const lists = listsOf(db, ownerId);
    const list = resolveListOf(db, lists, ownerId);
    const info = ownerReservationInfo(
      db,
      ownerId,
      ctx.clock.now(),
      listItemsOf(db, lists, ownerId, list),
      listMetaOf(db, ownerId, list),
    );
    const view: ReservationsView = {
      role: "owner",
      count: info.reservationCount ?? 0,
    };
    return view;
  }
  const me = reserverId(ctx, guestId);
  const shownKeys = shownKeysFor(db, ownerId, me, share);
  // Желание вернули из «Подарили» — закрытая бронь больше не значит «Уже
  // подарено»: желание снова свободно (брони не восстанавливаются, TECH_SPEC
  // §6). Владелец с другого устройства в этой базе не виден — там снимок.
  const activeKeys = activeKeysOf(db.wishlistItems[ownerId] ?? []);
  const view: ReservationsView = {
    role: "guest",
    items: db.reservations
      .filter(
        (reservation) =>
          reservation.ownerId === ownerId &&
          (!shownKeys || shownKeys.has(reservation.itemKey)) &&
          !(reservation.closedAt && activeKeys.has(reservation.itemKey)),
      )
      .map((reservation) => ({
        id: reservation.id,
        itemKey: reservation.itemKey,
        mine: Boolean(me) && reservation.reserver.userId === me,
        closed: Boolean(reservation.closedAt),
      })),
  };
  return view;
};

// POST /reservations — «Забронирую я».
export const createReservation: Handler = async (ctx, { body }) => {
  const input = parseInput(ReserveInputSchema, body);
  const me = reserverId(ctx, input.guestId);
  if (!me) throw new ApiError(400, "VALIDATION", "Не понятно, кто бронирует");
  if (me === input.ownerId) {
    throw new ApiError(403, "FORBIDDEN", "Это твой вишлист — бронируют друзья");
  }
  const reservation = await ctx.db.write((db): Reservation => {
    // Гость по снимку бронирует только его желания: чужой ключ — «Такого
    // желания нет», как будто его нет вовсе (spec §3.5).
    const snapshot = snapshotOfShare(db, input.ownerId, input.share);
    if (
      snapshot &&
      !snapshot.items.some((item) => item.key === input.itemKey)
    ) {
      throw notFound("Такого желания нет");
    }
    // Бронь от профиля — под его именем; профиль без имени получает
    // NAME_REQUIRED, и клиент сохраняет имя в профиль (DESIGN §8.5). Гость
    // без профиля (или со старой сессией, которой нет в базе) называется
    // только для брони.
    const profile = ctx.userId ? db.users[ctx.userId] : undefined;
    const name = profile ? requireNamed(profile).name : input.name;
    if (!name) throw validation("Напиши, как тебя зовут");
    const taken = db.reservations.find(
      (entry) =>
        entry.ownerId === input.ownerId &&
        entry.itemKey === input.itemKey &&
        !entry.closedAt,
    );
    if (taken && taken.reserver.userId === me) return taken;
    if (taken)
      throw new ApiError(409, "CONFLICT", "Кто-то уже выбрал этот подарок");
    const created: Reservation = {
      id: `rs_${nanoid(10)}`,
      ownerId: input.ownerId,
      itemKey: input.itemKey,
      reserver: { userId: me, name },
      at: nowIso(ctx.clock),
    };
    db.reservations.push(created);
    return created;
  });
  changed(ctx, ["reservations", "wishlist"]);
  return reservation;
};

// DELETE /reservations/:id — снять свою бронь.
export const deleteReservation: Handler = async (ctx, { params, query }) => {
  const { guestId } = parseInput(ReservationDeleteQuerySchema, query);
  const me = reserverId(ctx, guestId);
  await ctx.db.write((db) => {
    const reservation = db.reservations.find((entry) => entry.id === params.id);
    if (!reservation) throw notFound("Бронь не найдена");
    if (!me || reservation.reserver.userId !== me) {
      throw new ApiError(403, "FORBIDDEN", "Это не твоя бронь");
    }
    db.reservations = db.reservations.filter(
      (entry) => entry.id !== reservation.id,
    );
  });
  changed(ctx, ["reservations", "wishlist"]);
  return { ok: true };
};

// GET /me/reservations — «Я дарю» (auto-tasks P02): свои брони у друзей и по
// старым ссылкам, если про желание есть данные. Других бронирующих в ответе
// нет; повод — как его видят гости.
export const getMyReservations: Handler = async (ctx, { query }) => {
  const { guestId } = parseInput(ReservationDeleteQuerySchema, query);
  const db = await ctx.db.read();
  const me = reserverId(ctx, guestId);
  if (!me) return [];
  const now = ctx.clock.now();
  // Снимок, к которому строка «Я дарю» ведёт обратно (X03): из открытых этим
  // человеком, с этим желанием.
  const snapshots = Object.values(db.externalWishlists);
  const openedAt = db.openedWishlists[me] ?? {};
  const snapshotOf = (ownerId: string, itemKey: string) =>
    snapshotForReservation(snapshots, { ownerId, itemKey, openedAt });
  const friendIds = new Set(db.friends[me] ?? []);
  const list: MyReservation[] = [];
  for (const reservation of db.reservations) {
    if (reservation.reserver.userId !== me) continue;
    const base = {
      id: reservation.id,
      itemKey: reservation.itemKey,
      closed: Boolean(reservation.closedAt),
      ...(reservation.closedAt ? { closedAt: reservation.closedAt } : {}),
      at: reservation.at,
    };
    const owner = db.users[reservation.ownerId];
    if (owner) {
      const item = (db.wishlistItems[owner.id] ?? []).find(
        (entry) => itemKeyOf(entry) === reservation.itemKey,
      );
      if (!item) continue;
      // Не друг (вкладки, «Локальная сеть») — подпись «по ссылке».
      const byLink = !friendIds.has(owner.id);
      // «Вернуться к вишлисту» (spec §3.5): снимок, который открывал сам
      // человек, с этим желанием, и вишлист которого ещё жив. Иначе у
      // друга — профиль, у не-друга — строка без ссылки. Снимок, который
      // открывал кто-то другой в той же базе, не выдаём.
      const back = snapshotForReservation(
        snapshots.filter(
          (snapshot) =>
            openedAt[snapshot.id] && !isDeletedSnapshot(db, snapshot),
        ),
        { ownerId: owner.id, itemKey: reservation.itemKey, openedAt },
      );
      const wishlistUrl = back?.link;
      const lists = listsOf(db, owner.id);
      const fallback = defaultListFrom(db, owner.id);
      // Снимок без id — «Общий».
      const backList = back
        ? (lists.find((entry) => entry.id === back.meta.listId) ?? fallback)
        : null;
      // «из вишлиста „День рождения“» (§3.5): открытая ссылка или у друга —
      // его непустой вишлист с этим желанием; не-другу других не называем.
      const friendLists = byLink
        ? null
        : friendListsOf(db, owner.id).map((entry) => ({
            list: entry.list,
            items: listItemsOf(db, lists, owner.id, entry.list),
          }));
      const from = reservationListOf({
        back: backList,
        friendLists,
        itemKey: reservation.itemKey,
      });
      // Повод — того вишлиста, который строка называет; у друга без него —
      // того, где лежит желание. Не-другу без ссылки с этим желанием повода
      // нет: повод чужого ему вишлиста — тоже его содержимое.
      const occasionList =
        backList ??
        friendLists?.find((entry) => entry.list.id === from?.wishlistId)
          ?.list ??
        (byLink
          ? null
          : (lists.find((entry) => entry.id === item.wishlistId) ?? fallback));
      const occasion = occasionList
        ? occasionOfList(db, owner.id, occasionList, now)
        : undefined;
      list.push({
        ...base,
        ...(byLink ? { byLink } : {}),
        ...(wishlistUrl ? { wishlistUrl } : {}),
        ...from,
        owner: {
          id: owner.id,
          name: owner.name ?? "",
          avatarColor: owner.avatarColor,
        },
        item:
          item.source.kind === "product"
            ? { productId: item.source.productId }
            : {
                custom: {
                  title: item.source.custom.title,
                  priceMin: item.source.custom.priceMin,
                  priceMax: item.source.custom.priceMax,
                  url: item.source.custom.url,
                },
              },
        ...(occasion ? { occasion } : {}),
      });
      continue;
    }
    const external = snapshotOf(reservation.ownerId, reservation.itemKey);
    const item = external?.items.find(
      (entry) => entry.key === reservation.itemKey,
    );
    if (!external || !item) continue;
    list.push({
      ...base,
      byLink: true,
      ...(external.link ? { wishlistUrl: external.link } : {}),
      // Вишлист этой ссылки — его человек и открывал.
      ...(external.meta.listId ? { wishlistId: external.meta.listId } : {}),
      ...(external.meta.listName ? { listName: external.meta.listName } : {}),
      owner: {
        id: reservation.ownerId,
        name: external.owner.name,
        avatarColor: external.owner.avatarColor,
      },
      item: item.productId
        ? { productId: item.productId }
        : item.custom
          ? { custom: item.custom }
          : {},
      ...(external.meta.occasion ? { occasion: external.meta.occasion } : {}),
    });
  }
  return visibleMyReservations(list, now);
};
