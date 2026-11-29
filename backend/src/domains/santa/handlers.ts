import type { PlanParticipant } from "@swipeit/core/api/plans/types";
import {
  CreateSantaInputSchema,
  HandOverSantaInputSchema,
  JoinSantaInputSchema,
  SantaBoughtInputSchema,
  type SantaMe,
  type SantaMember,
  type SantaSummary,
  type SantaTickResult,
  type SantaView,
  type SantaWard,
  type SantaWardItem,
  SantaWishlistInputSchema,
  type UpdateSantaInput,
  UpdateSantaInputSchema,
  boughtIdeaOf,
  withBoughtIdea,
} from "@swipeit/core/api/santa/types";
import type { User } from "@swipeit/core/api/users/types";
import type { WishlistItem } from "@swipeit/core/api/wishlist/types";
import {
  conflict,
  forbidden,
  isApiError,
  nameRequired,
  notFound,
  validation,
} from "@swipeit/core/errors";
import { dative, hasNamesakes, toDateKey } from "@swipeit/core/format";
import {
  drawAssignments,
  drawIssueOf,
  drawIssueWithInvites,
} from "@swipeit/core/logic/draw";
import { occasionForOthersFrom } from "@swipeit/core/logic/occasion";
import {
  countInSantaBudget,
  SANTA_WISHES_ENOUGH,
} from "@swipeit/core/logic/santa-wishlist";
import {
  AFTER_DRAW_PATCH_MESSAGE,
  lockedAfterDraw,
  newOwnerText,
  termsChangedText,
} from "@swipeit/core/logic/santa-update";
import {
  findOwnWishlist,
  itemKeyOf,
  pickSantaWishlist,
} from "@swipeit/core/logic/wishlists";
import { parseInput } from "@swipeit/core/parse-input";
import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
} from "drizzle-orm";
import { nanoid } from "nanoid";

import {
  nowIso,
  type ServerContext,
  type ServerHandler,
  type Tx,
} from "../../context";
import {
  reservations,
  santaGames,
  santaMembers,
  users,
  wishlists,
} from "../../db/schema";
import { datesOf } from "../dates/handlers";
import { areFriends } from "../friends/handlers";
import {
  checkSantaMemberWishlist,
  countEvent,
  reachStep,
} from "../funnel/steps";
import { guestItemsOf } from "../guest/handlers";
import {
  notifySantaDrawFailed,
  notifySantaDrawn,
} from "../notifications/events";
import { readMe, readUser, type UserRow } from "../users/queries";
import { itemsOf } from "../wishlist/queries";
import {
  ensureDefaultList,
  listsOf,
  metaOf,
  ownListsOf,
  rowToWishlist,
  type WishlistRow,
} from "../wishlists/queries";
import { recordProfileInviteOpen } from "./invite-opens";
import { repairAfterRemoval } from "./repair";
import {
  insertGame,
  loadGame,
  saveAssignments,
  saveGame,
  type StoredGame,
  wardIdOf,
} from "./store";

// Тайный Санта на сервере (BACKEND.md B11) — те же правила, что у мока
// (frontend/src/shared/api/mock-server/handlers/santa.ts). Главное — чужие
// пары не видны никому (§4.6, п. 2): в загруженной игре пар нет вовсе,
// своего подопечного читает только wardIdOf. Каждая запись — под FOR UPDATE
// строки игры: двое, одновременно нажавшие «Провести жеребьёвку», получат
// одну жеребьёвку и CONFLICT.

const MAX_MEMBERS = 30;
// santa_members.ward_in_budget_at_open — smallint.
const MAX_SMALLINT = 32_767;

const unique = (ids: readonly string[]) => [...new Set(ids)];

const membersOf = (game: StoredGame) =>
  unique([...game.participantIds, ...game.invitedIds]);

const requireOwner = (game: StoredGame, user: UserRow, message: string) => {
  if (game.ownerId !== user.id) throw forbidden(message);
};

const requireGathering = (game: StoredGame) => {
  if (game.status !== "gathering") {
    throw conflict("Жеребьёвка уже прошла — менять игру нельзя");
  }
};

const requireDrawnParticipant = (game: StoredGame, user: UserRow) => {
  if (!game.participantIds.includes(user.id)) {
    throw forbidden("Ты не участвуешь в этой игре");
  }
  if (game.status !== "drawn") throw conflict("Жеребьёвки ещё не было");
};

// Участник глазами игры: имя, цвет и пол (для дательного падежа в тексте).
type Person = {
  audience: string;
  avatarColor: string;
  id: string;
  name: null | string;
};

const readPeople = async (
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, Person>> => {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({
      id: users.id,
      name: users.name,
      avatarColor: users.avatarColor,
      audience: users.audience,
    })
    .from(users)
    .where(inArray(users.id, [...ids]));
  return new Map(rows.map((row) => [row.id, row]));
};

const profileOf = (person: Person): PlanParticipant => ({
  id: person.id,
  name: person.name ?? "",
  avatarColor: person.avatarColor as User["avatarColor"],
  // Ботов на сервере нет (§7).
  isBot: false,
});

const genderOf = (person: Person | undefined) =>
  person?.audience === "male" || person?.audience === "female"
    ? person.audience
    : undefined;

// «Азамату некому дарить» — имя в дательном падеже для текста ошибки.
const describeIn = (people: Map<string, Person>) => (id: string) => {
  const person = people.get(id);
  return person?.name ? dative(person.name, genderOf(person)) : "Кому-то";
};

// Исключения — только организатору (S05): участнику, позванному и гостю
// по ссылке они рассказали бы о людях и сузили бы, кто твой Санта.
const publicOf = (
  game: StoredGame,
  role: SantaView["role"],
): SantaView["game"] => ({
  id: game.id,
  title: game.title,
  ownerId: game.ownerId,
  budget: game.budget,
  exchangeDate: game.exchangeDate,
  ...(game.drawAt ? { drawAt: game.drawAt } : {}),
  status: game.status,
  participantIds: game.participantIds,
  invitedIds: game.invitedIds,
  exclusions: role === "owner" ? game.exclusions : [],
  ...(game.drawnAt ? { drawnAt: game.drawnAt } : {}),
  createdAt: game.createdAt,
});

const roleOf = (game: StoredGame, userId: string): SantaView["role"] => {
  if (game.ownerId === userId) return "owner";
  if (game.participantIds.includes(userId)) return "participant";
  if (game.invitedIds.includes(userId)) return "invited";
  return "guest";
};

const envelopeOf = (game: StoredGame, userId: string) =>
  game.status !== "drawn"
    ? "sealed"
    : game.openedIds.includes(userId)
      ? "opened"
      : "ready";

// Цена желания: у товара — из каталога, у своего — что указал владелец.
const priceOf = (ctx: ServerContext, item: WishlistItem) => {
  if (item.source.kind === "product") {
    const product = ctx.catalog.productsById.get(item.source.productId);
    if (product) return { min: product.priceMin, max: product.priceMax };
    return { min: null, max: null };
  }
  const { priceMin, priceMax } = item.source.custom;
  return {
    min: priceMin ?? priceMax ?? null,
    max: priceMax ?? priceMin ?? null,
  };
};

// Сколько желаний человека в бюджете игры (по нижней цене, core
// santa-wishlist). Тот же счёт — у строки участника и подтверждения
// жеребьёвки (Z03), у ward_empty и у напоминания «Добавь пару желаний» (S10).
const inBudgetOf = (
  ctx: ServerContext,
  items: readonly WishlistItem[],
  budget: number,
) =>
  countInSantaBudget(
    items.map((item) => priceOf(ctx, item).min),
    budget,
  );

// ── Вишлист, который видит Санта (spec-multi-wishlists §2.9) ────────

type ChosenLists = Pick<StoredGame, "memberWishlists">;

// Выбранный участником в этой игре; не выбран или удалён (FK
// santa_members.wishlist_id on delete set null) — «Общий».
const santaListOf = async (
  tx: Tx,
  game: ChosenLists,
  userId: string,
): Promise<WishlistRow> => {
  const chosen = game.memberWishlists?.[userId];
  if (chosen) {
    const [row] = await tx
      .select()
      .from(wishlists)
      .where(and(eq(wishlists.id, chosen), eq(wishlists.ownerId, userId)))
      .limit(1);
    if (row) return row;
  }
  return ensureDefaultList(tx, userId);
};

// Желания, которые видит Санта участника: активные выбранного вишлиста, как
// у гостя по его ссылке. По ним — письмо, статусы, wishesInBudget,
// reserveForWard, напоминания и снимок жеребьёвки.
const santaWishesOf = async (tx: Tx, game: ChosenLists, userId: string) =>
  guestItemsOf(tx, userId, await santaListOf(tx, game, userId));

// Вишлист при вступлении и создании: явный — только свой (чужой — NOT_FOUND
// «Вишлист не найден»), без него — pickSantaWishlist: «Новый год» по поводу,
// потом по названию, иначе «Общий».
const chooseSantaList = async (
  tx: Tx,
  userId: string,
  wishlistId: string | undefined,
): Promise<string> => {
  const lists = await ownListsOf(tx, userId);
  if (wishlistId) return findOwnWishlist(lists, wishlistId).id;
  const picked = pickSantaWishlist(lists.map(rowToWishlist));
  return picked?.id ?? (await ensureDefaultList(tx, userId)).id;
};

// SantaMe.wishlist — название только самому участнику. С одним «Общим»
// поля нет: ответ прежний, выбирать нечего (spec §1.1).
const myListOf = async (
  tx: Tx,
  game: ChosenLists,
  userId: string,
): Promise<Pick<SantaMe, "wishlist">> => {
  const lists = await listsOf(tx, userId);
  if (lists.length < 2) return {};
  const chosen = game.memberWishlists?.[userId];
  const list =
    lists.find((row) => row.id === chosen) ??
    lists.find((row) => row.isDefault) ??
    lists[0];
  return list ? { wishlist: { id: list.id, name: list.name } } : {};
};

// Сколько желаний участника в бюджете игры — по вишлисту, который видит его
// Санта.
export const wishesInBudget = async (
  ctx: ServerContext,
  game: ChosenLists & Pick<StoredGame, "budget">,
  userId: string,
) => inBudgetOf(ctx, await santaWishesOf(ctx.tx, game, userId), game.budget);

// Желание в письме Санты: цена, бюджет и чья бронь.
const wardItemOf = (
  ctx: ServerContext,
  game: StoredGame,
  item: WishlistItem,
  reserver: string | undefined,
  santaId: string,
): SantaWardItem => {
  const price = priceOf(ctx, item);
  return {
    ...(reserver === santaId ? { reservedByMe: true } : {}),
    ...(reserver && reserver !== santaId ? { reserved: true } : {}),
    key: itemKeyOf(item),
    ...(item.source.kind === "product"
      ? { productId: item.source.productId }
      : {
          custom: {
            title: item.source.custom.title,
            priceMin: item.source.custom.priceMin,
            priceMax: item.source.custom.priceMax,
            url: item.source.custom.url,
          },
        }),
    priority: item.priority,
    ...(item.variantChoice ? { variantChoice: item.variantChoice } : {}),
    ...(item.note ? { note: item.note } : {}),
    priceMin: price.min,
    priceMax: price.max,
    overBudget: price.min !== null && price.min > game.budget,
  };
};

// «Ты купил: …» остаётся в письме, даже если подопечный сменил вишлист и
// купленного в новом нет (§5.3): бронь — Санты, желание он уже видел.
const boughtElsewhereOf = async (
  tx: Tx,
  wardId: string,
  shownKeys: ReadonlySet<string>,
  myKeys: ReadonlySet<string>,
): Promise<WishlistItem[]> => {
  if ([...myKeys].every((key) => shownKeys.has(key))) return [];
  const found = new Map<string, WishlistItem>();
  for (const item of await itemsOf(tx, wardId)) {
    const key = itemKeyOf(item);
    if (item.status !== "active" || shownKeys.has(key)) continue;
    if (myKeys.has(key) && !found.has(key)) found.set(key, item);
  }
  return [...found.values()];
};

// Подопечный с вишлистом — активные желания, как у гостя (T11).
const wardOf = async (
  ctx: ServerContext,
  game: StoredGame,
  wardId: string,
  santaId: string,
): Promise<null | SantaWard> => {
  const ward = (await readPeople(ctx.tx, [wardId])).get(wardId);
  if (!ward) return null;
  // Выбранный вишлист подопечного (§2.9): его желания, повод и сообщение.
  // Названия Санта не видит — подопечный назвал вишлист для себя (§4.8).
  const list = await santaListOf(ctx.tx, game, wardId);
  const meta = await metaOf(ctx.tx, wardId, list);
  const occasion = occasionForOthersFrom(
    await datesOf(ctx.tx, wardId),
    meta.occasion,
    ctx.clock.now(),
  );
  // Открытые брони на вишлист подопечного (X02): ключ → кто бронировал.
  const reservers = new Map(
    (
      await ctx.tx
        .select({ itemKey: reservations.itemKey, by: reservations.reserverId })
        .from(reservations)
        .where(
          and(eq(reservations.ownerRef, wardId), isNull(reservations.closedAt)),
        )
    ).map((row) => [row.itemKey, row.by]),
  );
  const shown = await guestItemsOf(ctx.tx, wardId, list);
  const myKeys = new Set(
    [...reservers].filter(([, by]) => by === santaId).map(([key]) => key),
  );
  const extra = await boughtElsewhereOf(
    ctx.tx,
    wardId,
    new Set(shown.map(itemKeyOf)),
    myKeys,
  );
  const wishlist = [
    ...shown.map((item) =>
      wardItemOf(ctx, game, item, reservers.get(itemKeyOf(item)), santaId),
    ),
    // Купил не из выбранного сейчас (OR07) — в письме отдельно сверху.
    ...extra.map((item) => ({
      ...wardItemOf(ctx, game, item, reservers.get(itemKeyOf(item)), santaId),
      outsideList: true,
    })),
  ];
  return {
    ...profileOf(ward),
    // Кому подарок (auto-tasks-ux-8 OS02) — для идей; только его Санте.
    audience: genderOf(ward) ?? "all",
    ...(occasion ? { occasion } : {}),
    ...(meta.message ? { message: meta.message } : {}),
    // Уже выбранное друзьями — вниз (X02).
    wishlist: wishlist.sort(
      (a, b) => Number(Boolean(a.reserved)) - Number(Boolean(b.reserved)),
    ),
    overBudgetCount: wishlist.filter(
      (item) => item.overBudget && !item.outsideList,
    ).length,
    // Сменил вишлист после жеребьёвки (OR07) — только дата.
    ...(game.memberWishlistsChangedAt?.[wardId]
      ? { listUpdatedAt: game.memberWishlistsChangedAt[wardId] }
      : {}),
  };
};

// Гостю (превью по ссылке, X07) — только профиль и joined (S05): готов ли
// чей-то вишлист и кто вскрыл письмо, знать ему незачем.
// Организатор — первым, остальные по порядку вступления: после «Передать
// роль» (S04) он может быть не первым вступившим.
const ownerFirst = (game: StoredGame) => [
  ...membersOf(game).filter((id) => id === game.ownerId),
  ...membersOf(game).filter((id) => id !== game.ownerId),
];

const memberList = async (
  ctx: ServerContext,
  game: StoredGame,
  people: Map<string, Person>,
  role: SantaView["role"],
): Promise<SantaMember[]> => {
  const result: SantaMember[] = [];
  for (const id of ownerFirst(game)) {
    const person = people.get(id);
    if (!person) continue;
    const joined = game.participantIds.includes(id);
    if (role === "guest") {
      result.push({ ...profileOf(person), joined });
      continue;
    }
    // Активные желания без повторов — как у гостя и в письме Санты: по
    // вишлисту, который увидит Санта (§2.9).
    const wishes = await santaWishesOf(ctx.tx, game, id);
    result.push({
      ...profileOf(person),
      hasWishlist: wishes.length > 0,
      joined,
      opened: game.openedIds.includes(id),
      wishesInBudget: inBudgetOf(ctx, wishes, game.budget),
    });
  }
  return result;
};

const drawIssue = (game: StoredGame, people: Map<string, Person>) =>
  game.status === "drawn"
    ? null
    : drawIssueWithInvites(
        game.participantIds,
        game.invitedIds,
        game.exclusions,
        describeIn(people),
        (id) => people.get(id)?.name ?? "кто-то",
      );

const boughtIdeaFor = (game: StoredGame, userId: string) => {
  const productId = game.boughtIds.includes(userId)
    ? game.boughtIdeas?.[userId]
    : undefined;
  return productId ? { ideaProductId: productId } : {};
};

// Игра глазами userId. Подопечный — только свой: wardIdOf(santa = userId).
const viewOf = async (
  ctx: ServerContext,
  game: StoredGame,
  userId: string,
  { withWard }: { withWard: boolean } = { withWard: true },
): Promise<SantaView> => {
  const people = await readPeople(ctx.tx, membersOf(game));
  const joined = game.participantIds.includes(userId);
  const role = roleOf(game, userId);
  // Причина неудачи и drawIssue называют людей из исключений — только
  // организатору (S05). Отметку «не прошла» видят все.
  const owner = role === "owner";
  const wardId =
    joined && game.status === "drawn"
      ? await wardIdOf(ctx.tx, game.id, userId)
      : null;
  return {
    game: publicOf(game, role),
    members: await memberList(ctx, game, people, role),
    role,
    me: joined
      ? {
          envelope: envelopeOf(game, userId),
          bought: game.boughtIds.includes(userId),
          // Купленная идея из письма (T32) — только самому Санте.
          ...boughtIdeaFor(game, userId),
          ward:
            withWard && wardId ? await wardOf(ctx, game, wardId, userId) : null,
          // Жеребьёвка была, а пары нет — подопечный удалил профиль (Q05).
          ...(game.status === "drawn" && !wardId ? { wardLeft: true } : {}),
          // Свой вишлист в игре — и в карточке списка (OR01): по нему
          // подсказка «Собери вишлист» считает выбранный, а не «Общий».
          ...(await myListOf(ctx.tx, game, userId)),
        }
      : null,
    boughtCount: game.boughtIds.length,
    openedCount: game.openedIds.length,
    // Убрали меня (Z01) — только мне.
    ...(game.removedIds.includes(userId) ? { removed: true } : {}),
    drawIssue: owner ? drawIssue(game, people) : null,
    drawFailed: game.drawFailed
      ? owner
        ? game.drawFailed
        : { at: game.drawFailed.at }
      : null,
  };
};

// Карточка в списке: подопечный — только после вскрытия, без вишлиста.
// Свой выбранный вишлист (SantaMe.wishlist) — как в SantaView, только себе
// (auto-tasks-ux-7 OR01).
const summaryOf = async (
  ctx: ServerContext,
  game: StoredGame,
  userId: string,
): Promise<SantaSummary> => {
  const view = await viewOf(ctx, game, userId, { withWard: false });
  if (!view.me) return { ...view, me: null };
  const wardId =
    view.me.envelope === "opened"
      ? await wardIdOf(ctx.tx, game.id, userId)
      : null;
  const ward = wardId ? (await readPeople(ctx.tx, [wardId])).get(wardId) : null;
  return {
    ...view,
    me: {
      envelope: view.me.envelope,
      bought: view.me.bought,
      ward: ward ? profileOf(ward) : null,
      ...(view.me.wishlist ? { wishlist: view.me.wishlist } : {}),
    },
  };
};

// Без by: по «кто сделал» другие узнали бы, кто вскрыл конверт или купил
// подарок, а видны только счётчики (§4.6, п. 2; §5).
// Вступившим и позванным, плюс тому, кто сделал, и, если есть, убранному
// (§5).
const changed = (
  ctx: ServerContext,
  game: StoredGame,
  extra: readonly string[] = [],
) =>
  ctx.events.publish({ type: "db:changed", scope: ["santa"], id: game.id }, [
    ...game.participantIds,
    ...game.invitedIds,
    ctx.userId ?? "",
    ...extra,
  ]);

const readNamedMe = async (ctx: ServerContext): Promise<UserRow> => {
  const me = await readMe(ctx);
  if (!me.name) throw nameRequired();
  return me;
};

// Даты игры по часам сервера: обмен — не в прошлом, жеребьёвка — в
// будущем и не позже дня обмена.
const checkDates = (
  ctx: ServerContext,
  exchangeDate: string,
  drawAt: string | undefined,
) => {
  const now = ctx.clock.now();
  if (exchangeDate < toDateKey(now)) {
    throw validation("Дата обмена уже прошла");
  }
  if (drawAt === undefined) return;
  const at = Date.parse(drawAt);
  if (at <= now) throw validation("Дата жеребьёвки уже прошла");
  if (toDateKey(at) > exchangeDate) {
    throw validation("Жеребьёвка должна пройти до обмена подарками");
  }
};

const normalizeExclusions = (
  game: StoredGame,
  exclusions: Array<[string, string]>,
): Array<[string, string]> => {
  const members = new Set(membersOf(game));
  const seen = new Set<string>();
  const result: Array<[string, string]> = [];
  for (const [a, b] of exclusions) {
    if (a === b) throw validation("Человек и так не дарит сам себе");
    if (!members.has(a) || !members.has(b)) {
      throw validation("В исключениях — тот, кого нет в игре");
    }
    const key = a < b ? `${a}\n${b}` : `${b}\n${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push([a, b]);
  }
  return result;
};

// Невозможные исключения — ошибка сразу, до жеребьёвки (T17).
const checkExclusionsPossible = async (tx: Tx, game: StoredGame) => {
  const members = membersOf(game);
  if (members.length < 3) return;
  const people = await readPeople(tx, members);
  const issue = drawIssueOf(members, game.exclusions, describeIn(people));
  if (issue) throw conflict(issue);
};

// Действие под блокировкой строки игры: изменить копию, записать разницу.
const withGame = async <T>(
  ctx: ServerContext,
  id: string,
  mutate: (game: StoredGame) => Promise<T> | T,
): Promise<{ game: StoredGame; result: T }> => {
  const before = await loadGame(ctx.tx, id, { lock: true });
  const game = structuredClone(before);
  const result = await mutate(game);
  await saveGame(ctx.tx, before, game, ctx.clock.now());
  return { game, result };
};

// ── Маршруты ────────────────────────────────────────────────────────

// GET /santa — мои игры (участвую или позван), новые сверху.
export const listSantaGames: ServerHandler = async (ctx) => {
  const me = await readMe(ctx);
  const rows = await ctx.tx
    .select({ id: santaGames.id })
    .from(santaGames)
    .innerJoin(
      santaMembers,
      and(
        eq(santaMembers.gameId, santaGames.id),
        eq(santaMembers.userId, me.id),
      ),
    )
    .orderBy(desc(santaGames.createdAt), desc(santaGames.seq));
  const result: SantaSummary[] = [];
  for (const { id } of rows) {
    result.push(
      await summaryOf(ctx, await loadGame(ctx.tx, id, { lock: false }), me.id),
    );
  }
  return result;
};

// GET /santa/:id — игра глазами того, кто спрашивает. Открыть может любой
// (экран приглашения); своя пара — только участнику.
export const getSantaGame: ServerHandler = async (ctx, { params }) => {
  // Без профиля — гость по приглашению (X07): роль guest, «моего» нет.
  const me = ctx.userId ? await readMe(ctx) : null;
  const game = await loadGame(ctx.tx, params.id ?? "", { lock: false });
  // Экран вступления (metrics-4 M28): новичок открыл ссылку без профиля, а
  // профиль создал «Вступить» — и сразу читает игру. Это и есть его
  // открытие приглашения с профилем; первое на человека, как у ссылки.
  // Организатор, участник, убранный, игра после жеребьёвки и фоновое
  // перечитывание — не открытие.
  if (
    me &&
    !ctx.isRefetch &&
    game.status === "gathering" &&
    game.ownerId !== me.id &&
    !game.participantIds.includes(me.id) &&
    !game.removedIds.includes(me.id)
  ) {
    await recordProfileInviteOpen(ctx.tx, game.id, me.id, ctx.clock.now());
  }
  return viewOf(ctx, game, me?.id ?? "");
};

// POST /santa — организатор вступил сразу, друзья — «позваны».
export const createSantaGame: ServerHandler = async (ctx, { body }) => {
  const input = parseInput(CreateSantaInputSchema, body);
  const drawAt = input.drawMode === "date" ? input.drawAt : undefined;
  checkDates(ctx, input.exchangeDate, drawAt);
  // Имя участника — на конверте Санты: без него игру не начать.
  const owner = await readNamedMe(ctx);
  const invited = unique(input.participantIds).filter((id) => id !== owner.id);
  for (const id of invited) {
    const friend = await readUser(ctx.tx, id);
    if (!friend?.name) throw validation("Такого друга нет");
    if (!(await areFriends(ctx.tx, owner.id, id))) {
      throw validation(
        "Позвать можно только друзей — остальным отправь ссылку",
      );
    }
  }
  const game: StoredGame = {
    id: `sg_${nanoid(10)}`,
    title: input.title,
    ownerId: owner.id,
    budget: input.budget,
    exchangeDate: input.exchangeDate,
    ...(drawAt ? { drawAt: new Date(drawAt).toISOString() } : {}),
    status: "gathering",
    participantIds: [owner.id],
    invitedIds: invited,
    exclusions: [],
    openedIds: [],
    boughtIds: [],
    removedIds: [],
    // Организатор тоже участник: какой вишлист увидит его Санта (§2.9).
    memberWishlists: {
      [owner.id]: await chooseSantaList(ctx.tx, owner.id, input.wishlistId),
    },
    createdAt: nowIso(ctx.clock),
  };
  game.exclusions = normalizeExclusions(game, input.exclusions);
  await checkExclusionsPossible(ctx.tx, game);
  await insertGame(ctx.tx, game, ctx.clock.now());
  await reachStep(ctx.tx, owner.id, "santa_created", ctx.clock.now());
  // Организатор вступил сразу — и в воронке тоже (metrics-3 M23): иначе
  // «вступили → 3+ желания» считал его в числителе, но не в знаменателе.
  await reachStep(ctx.tx, owner.id, "santa_joined", ctx.clock.now());
  // Вишлист собран до игры — шаг santa_member_wishlist сразу (metrics-2 M16).
  await checkSantaMemberWishlist(ctx.tx, owner.id, ctx.clock.now());
  changed(ctx, game);
  return viewOf(ctx, game, owner.id);
};

// PATCH /santa/:id — только организатор. До жеребьёвки — всё, после —
// только дата обмена (R03: праздник перенесли). Бюджет или дата обмена
// поменялись — участникам тост, организатору — нет.
export const updateSantaGame: ServerHandler = async (ctx, { params, body }) => {
  const patch = parseInput(UpdateSantaInputSchema, body);
  const me = await readMe(ctx);
  const { game, result: notice } = await withGame(
    ctx,
    params.id ?? "",
    async (game) => {
      requireOwner(game, me, "Менять игру может только организатор");
      const before = { ...game };
      if (game.status === "drawn") {
        if (lockedAfterDraw(patch)) throw conflict(AFTER_DRAW_PATCH_MESSAGE);
        if (patch.exchangeDate !== undefined) {
          checkDates(ctx, patch.exchangeDate, undefined);
          game.exchangeDate = patch.exchangeDate;
        }
        return termsChangedText(before, game);
      }
      await updateGathering(ctx, game, patch);
      return termsChangedText(before, game);
    },
  );
  changed(ctx, game);
  if (notice) {
    const others = game.participantIds.filter((id) => id !== game.ownerId);
    for (const forUserId of others) {
      ctx.events.publish({ type: "toast", text: notice, forUserId }, [
        forUserId,
      ]);
    }
  }
  return viewOf(ctx, game, me.id);
};

// Правка до жеребьёвки: любые поля, даты и исключения — с проверкой.
const updateGathering = async (
  ctx: ServerContext,
  game: StoredGame,
  patch: UpdateSantaInput,
) => {
  clearDrawFailed(game);
  if (patch.title !== undefined) game.title = patch.title;
  if (patch.budget !== undefined) game.budget = patch.budget;
  const exchangeDate = patch.exchangeDate ?? game.exchangeDate;
  let drawAt = game.drawAt;
  if (patch.drawMode === "manual") drawAt = undefined;
  else if (patch.drawAt !== undefined) drawAt = patch.drawAt;
  // Даты проверяем, только если их меняли: старая дата жеребьёвки могла
  // пройти, пока игра ждала (тогда её проведёт планировщик).
  if (
    patch.exchangeDate !== undefined ||
    patch.drawAt !== undefined ||
    patch.drawMode !== undefined
  ) {
    checkDates(ctx, exchangeDate, drawAt);
  }
  game.exchangeDate = exchangeDate;
  if (drawAt) game.drawAt = new Date(drawAt).toISOString();
  else delete game.drawAt;
  if (patch.exclusions !== undefined) {
    game.exclusions = normalizeExclusions(game, patch.exclusions);
    await checkExclusionsPossible(ctx.tx, game);
  }
};

// POST /santa/:id/join { wishlistId? } — позванный по кнопке или кто угодно
// по ссылке. Только до жеребьёвки и не больше 30 человек — под блокировкой
// строки игры. Без wishlistId — pickSantaWishlist (§2.9); повторное
// вступление вишлист не меняет (для этого POST /santa/:id/wishlist).
export const joinSantaGame: ServerHandler = async (ctx, { params, body }) => {
  const { wishlistId } = parseInput(JoinSantaInputSchema, body ?? {});
  // Сначала — есть ли игра: на битую ссылку имя спрашивать незачем.
  await loadGame(ctx.tx, params.id ?? "", { lock: false });
  const me = await readNamedMe(ctx);
  const { game, result: joined } = await withGame(
    ctx,
    params.id ?? "",
    async (game) => {
      if (game.participantIds.includes(me.id)) return false;
      if (game.status !== "gathering") {
        throw conflict("Жеребьёвка уже прошла — вступить нельзя");
      }
      if (game.removedIds.includes(me.id)) {
        throw conflict("Организатор убрал тебя из этой игры");
      }
      if (game.participantIds.length >= MAX_MEMBERS) {
        throw conflict("В игре уже 30 человек — больше нельзя");
      }
      game.memberWishlists = {
        ...game.memberWishlists,
        [me.id]: await chooseSantaList(ctx.tx, me.id, wishlistId),
      };
      game.participantIds.push(me.id);
      game.invitedIds = game.invitedIds.filter((id) => id !== me.id);
      clearDrawFailed(game);
      return true;
    },
  );
  if (joined) {
    // Вступление в Санту дружбы не создаёт (решение владельца по
    // auto-tasks-ux-7 OR04): экран вступления спрашивает только, какой
    // вишлист увидит Санта, — организатор (часто HR или руководитель) не
    // должен заодно видеть остальные вишлисты коллег. Игре дружба не нужна:
    // участники видят друг друга как соучастники (GET /users/:id).
    await reachStep(ctx.tx, me.id, "santa_joined", ctx.clock.now());
    // Вишлист игры уже выбран и записан: собран до вступления — шаг сразу
    // (metrics-2 M16), а не после следующего «Хочу».
    await checkSantaMemberWishlist(ctx.tx, me.id, ctx.clock.now());
    changed(ctx, game);
  }
  return viewOf(ctx, game, me.id);
};

// Убрать человека до жеребьёвки (Q05): из вступивших, позванных и
// исключений. Невозможные после этого исключения игру не блокируют —
// drawIssue объяснит, что не так.
const dropMember = (game: StoredGame, userId: string) => {
  // Выбор вишлиста уходит вместе с человеком: вступит снова — выберет заново.
  game.memberWishlists = Object.fromEntries(
    Object.entries(game.memberWishlists ?? {}).filter(([id]) => id !== userId),
  );
  game.participantIds = game.participantIds.filter((id) => id !== userId);
  game.invitedIds = game.invitedIds.filter((id) => id !== userId);
  game.exclusions = game.exclusions.filter(
    ([a, b]) => a !== userId && b !== userId,
  );
};

// POST /santa/:id/leave — «Выйти из игры»: как в моке.
export const leaveSantaGame: ServerHandler = async (ctx, { params }) => {
  const me = await readMe(ctx);
  const { game, result: didChange } = await withGame(
    ctx,
    params.id ?? "",
    (game) => {
      if (!membersOf(game).includes(me.id)) return false;
      if (game.ownerId === me.id) {
        throw forbidden("Организатор не может выйти из игры");
      }
      if (game.status !== "gathering") {
        throw conflict("Жеребьёвка уже прошла — выйти нельзя");
      }
      dropMember(game, me.id);
      clearDrawFailed(game);
      return true;
    },
  );
  if (didChange) changed(ctx, game);
  return viewOf(ctx, game, me.id);
};

// DELETE /santa/:id/members/:userId — «Убрать из игры»: как в моке.
export const removeSantaMember: ServerHandler = async (ctx, { params }) => {
  const me = await readMe(ctx);
  const target = params.userId ?? "";
  const { game: changedGame, result: afterDraw } = await withGame(
    ctx,
    params.id ?? "",
    (game) => {
      requireOwner(game, me, "Убрать участника может только организатор");
      if (target === game.ownerId) throw validation("Себя убрать нельзя");
      if (!membersOf(game).includes(target)) {
        throw notFound("Такого участника нет");
      }
      // После жеребьёвки (R05): отпуск, болезнь — пары чинятся, как при
      // удалении профиля. Меньше троих — игру проще провести заново.
      const drawn = game.status === "drawn";
      if (drawn && game.participantIds.length - 1 < 3) {
        throw conflict("Останется меньше троих — проще провести игру заново");
      }
      dropMember(game, target);
      game.openedIds = game.openedIds.filter((id) => id !== target);
      game.boughtIds = game.boughtIds.filter((id) => id !== target);
      game.removedIds = unique([...game.removedIds, target]);
      clearDrawFailed(game);
      return drawn;
    },
  );
  let game = changedGame;
  if (afterDraw) {
    await repairAfterRemoval(ctx, game.id, target);
    await countEvent(
      ctx.tx,
      "santa_removed_after_draw",
      ctx.clock.now(),
      me.id,
    );
    ctx.events.publish(
      {
        type: "toast",
        text: `Организатор убрал тебя из игры «${game.title}»`,
        forUserId: target,
      },
      [target],
    );
    // Письмо Санты ушедшего снова запечатано — перечитываем игру.
    game = await loadGame(ctx.tx, game.id, { lock: false });
  }
  changed(ctx, game, [target]);
  return viewOf(ctx, game, me.id);
};

// POST /santa/:id/owner { userId } — «Передать роль организатора» (S04): как
// в моке. Под блокировкой строки игры: меняется только owner_id, пары
// (santa_assignments) не трогаются и новому организатору не видны — роль
// даёт вести игру, а не читать чужие письма.
export const handOverSantaGame: ServerHandler = async (
  ctx,
  { params, body },
) => {
  const { userId: target } = parseInput(HandOverSantaInputSchema, body ?? {});
  const me = await readMe(ctx);
  const { game } = await withGame(ctx, params.id ?? "", (game) => {
    requireOwner(game, me, "Передать игру может только организатор");
    if (target === me.id) throw validation("Ты уже организатор этой игры");
    if (!game.participantIds.includes(target)) {
      throw validation("Передать игру можно только тому, кто в ней");
    }
    game.ownerId = target;
  });
  changed(ctx, game);
  ctx.events.publish(
    { type: "toast", text: newOwnerText(game.title), forUserId: target },
    [target],
  );
  return viewOf(ctx, game, me.id);
};

// POST /santa/:id/wishlist { wishlistId } — сменить свой вишлист в игре
// (spec §2.9, §5.3): только вступивший, до и после жеребьёвки — Санта сразу
// видит новый (событие santa → перечитать). Вишлист — только свой (чужой —
// NOT_FOUND). Тот же — ничего не меняет. Событие — без by и без названия:
// другие участники и организатор выбора не видят.
export const setSantaWishlist: ServerHandler = async (
  ctx,
  { params, body },
) => {
  const { wishlistId } = parseInput(SantaWishlistInputSchema, body ?? {});
  const me = await readMe(ctx);
  const { game, result: didChange } = await withGame(
    ctx,
    params.id ?? "",
    async (game) => {
      if (!game.participantIds.includes(me.id)) {
        throw forbidden("Ты не участвуешь в этой игре");
      }
      const list = findOwnWishlist(await ownListsOf(ctx.tx, me.id), wishlistId);
      const before = (await santaListOf(ctx.tx, game, me.id)).id;
      game.memberWishlists = { ...game.memberWishlists, [me.id]: list.id };
      // После жеребьёвки письмо Санты меняется — в нём «Вишлист обновлён
      // <дата>» (OR07), как у мока.
      if (before !== list.id && game.status === "drawn") {
        game.memberWishlistsChangedAt = {
          ...game.memberWishlistsChangedAt,
          [me.id]: new Date(ctx.clock.now()).toISOString(),
        };
      }
      return before !== list.id;
    },
  );
  if (didChange) {
    // В новом вишлисте уже три желания — шаг santa_member_wishlist (§5.5).
    await checkSantaMemberWishlist(ctx.tx, me.id, ctx.clock.now());
    changed(ctx, game);
  }
  return viewOf(ctx, game, me.id);
};

// Тёзки среди вступивших (R04): как часто жеребьёвка идёт с возможным
// двойником — одним человеком с двух телефонов.
const countNamesakes = async (
  ctx: ServerContext,
  game: StoredGame,
  now: number,
  initiatorId: string,
) => {
  const people = await readPeople(ctx.tx, game.participantIds);
  const names = game.participantIds.map((id) => people.get(id)?.name ?? "");
  if (hasNamesakes(names)) {
    await countEvent(ctx.tx, "santa_drawn_with_namesakes", now, initiatorId);
  }
};

// Готовность к жеребьёвке (M04) — те же числа, что «Сейчас» (readLive):
// вступившие, позванные и не вступившие, с вишлистом, с тремя желаниями в
// бюджете. Только числа, без id; пишется один раз — строка игры уже
// заблокирована, вторая жеребьёвка получит CONFLICT раньше.
const writeDrawSnapshot = async (ctx: ServerContext, game: StoredGame) => {
  let withWishlist = 0;
  let enoughInBudget = 0;
  // По вишлисту, который видит Санта каждого (§2.9).
  for (const userId of game.participantIds) {
    const items = await santaWishesOf(ctx.tx, game, userId);
    if (items.length > 0) withWishlist += 1;
    if (inBudgetOf(ctx, items, game.budget) >= SANTA_WISHES_ENOUGH) {
      enoughInBudget += 1;
    }
  }
  await ctx.tx
    .update(santaGames)
    .set({
      drawSnapshot: {
        members: game.participantIds.length,
        invitedDropped: game.invitedIds.length,
        withWishlist,
        enoughInBudget,
      },
    })
    .where(and(eq(santaGames.id, game.id), isNull(santaGames.drawSnapshot)));
};

// Жеребьёвка — общая для кнопки и планировщика. Пары — среди вступивших;
// кто так и не вступил, выбывает.
const performDraw = async (ctx: ServerContext, game: StoredGame) => {
  const people = await readPeople(ctx.tx, game.participantIds);
  const assignments = drawAssignments(
    game.participantIds,
    game.exclusions,
    ctx.random,
    describeIn(people),
  );
  // Пары сошлись — до того, как позванные выбыли.
  await writeDrawSnapshot(ctx, game);
  game.status = "drawn";
  game.drawnAt = nowIso(ctx.clock);
  game.invitedIds = [];
  // Провели вручную после неудачи по дате — отметка больше не нужна (R08).
  clearDrawFailed(game);
  return assignments;
};

// POST /santa/:id/draw — «Провести жеребьёвку»: только организатор.
export const drawSantaGame: ServerHandler = async (ctx, { params }) => {
  const me = await readMe(ctx);
  const { game, result: assignments } = await withGame(
    ctx,
    params.id ?? "",
    async (game) => {
      requireOwner(game, me, "Жеребьёвку проводит организатор");
      requireGathering(game);
      return performDraw(ctx, game);
    },
  );
  await saveAssignments(ctx.tx, game.id, assignments);
  await notifySantaDrawn(ctx.tx, game, ctx.clock.now());
  // Компания разыграла Санту (Q02): по игре, жеребьёвка бывает одна.
  await countEvent(ctx.tx, "santa_drawn_group", ctx.clock.now(), me.id);
  await countNamesakes(ctx, game, ctx.clock.now(), me.id);
  changed(ctx, game);
  return viewOf(ctx, game, me.id);
};

// POST /santa/:id/open — вскрыл конверт; повтор ничего не меняет. Меньше
// трёх желаний подопечного в бюджете — шаг воронки ward_empty (P09).
export const openSantaEnvelope: ServerHandler = async (ctx, { params }) => {
  const me = await readMe(ctx);
  const { game, result: opened } = await withGame(
    ctx,
    params.id ?? "",
    (game) => {
      requireDrawnParticipant(game, me);
      if (game.openedIds.includes(me.id)) return false;
      game.openedIds.push(me.id);
      return true;
    },
  );
  if (opened) {
    const wardId = await wardIdOf(ctx.tx, game.id, me.id);
    await reachStep(ctx.tx, me.id, "envelope_opened", ctx.clock.now());
    if (wardId) {
      const inBudget = await wishesInBudget(ctx, game, wardId);
      // Знал ли Санта, что дарить, когда открыл письмо (metrics-2 M14):
      // число — в строку участника, только для отчёта пилота. Вскрытие
      // одно: новое письмо после «Убрать» запечатано заново (store).
      await ctx.tx
        .update(santaMembers)
        .set({ wardInBudgetAtOpen: Math.min(inBudget, MAX_SMALLINT) })
        .where(
          and(eq(santaMembers.gameId, game.id), eq(santaMembers.userId, me.id)),
        );
      // Меньше трёх желаний в бюджете — тот же порог, что у идей P05 (Q02).
      if (inBudget < SANTA_WISHES_ENOUGH) {
        await reachStep(ctx.tx, me.id, "ward_empty", ctx.clock.now());
      }
    }
    changed(ctx, game);
  }
  return viewOf(ctx, game, me.id);
};

// POST /santa/:id/bought { bought?, itemKey?, ideaProductId? } — «Я купил
// подарок», смена покупки и снять отметку (Y05). ideaProductId — идея из
// письма (T32): «Другое» без брони, только id каталога; видит её только сам
// Санта (SantaMe.ideaProductId), подопечному не уходит никогда.
//
// Бронь Санты (X02) — его открытая бронь на вишлисте подопечного. Ровно
// одна: сменил покупку — бронь переезжает на новое желание, «Другое» или
// снял отметку — бронь снимается, и друзья подопечного снова могут это
// подарить. Всё в одной транзакции: занятое желание — CONFLICT, и старая
// бронь остаётся.
export const setSantaBought: ServerHandler = async (ctx, { params, body }) => {
  const input = parseInput(SantaBoughtInputSchema, body ?? {});
  const { bought, itemKey } = input;
  const idea = boughtIdeaOf(input);
  if (idea && !ctx.catalog.productsById.has(idea)) {
    throw notFound("Такого подарка нет в каталоге");
  }
  const me = await readMe(ctx);
  const { game, result: changedNow } = await withGame(
    ctx,
    params.id ?? "",
    (game) => {
      requireDrawnParticipant(game, me);
      if (!game.openedIds.includes(me.id)) {
        throw conflict("Сначала открой конверт");
      }
      const was = game.boughtIds.includes(me.id);
      const others = game.boughtIds.filter((id) => id !== me.id);
      game.boughtIds = bought ? [...others, me.id] : others;
      const ideaBefore = game.boughtIdeas?.[me.id] ?? null;
      game.boughtIdeas = withBoughtIdea(game.boughtIdeas, me.id, idea);
      // Сменил идею — тоже изменение: письмо в другой вкладке перечитает.
      return was !== bought || ideaBefore !== idea;
    },
  );
  const wardId = await wardIdOf(ctx.tx, game.id, me.id);
  if (wardId) {
    const keep = bought ? itemKey : undefined;
    // «Купил: …» — бронь желания подопечного под своим именем: у гостей и
    // других Сант оно занято, подопечный, как всегда, не видит кто.
    if (keep) await reserveForWard(ctx, game, wardId, keep, me);
    await releaseForWard(ctx, wardId, me, keep);
  }
  if (changedNow) changed(ctx, game);
  if (changedNow && bought) {
    await reachStep(ctx.tx, me.id, "santa_bought", ctx.clock.now());
  }
  // North Star пилота (M04): купил желание из вишлиста, а не «Другое». Раз
  // на человека: сменил покупку — не заново.
  if (bought && itemKey && wardId) {
    await reachStep(
      ctx.tx,
      me.id,
      "santa_bought_from_wishlist",
      ctx.clock.now(),
    );
  }
  return viewOf(ctx, game, me.id);
};

const reserveForWard = async (
  ctx: ServerContext,
  game: StoredGame,
  wardId: string,
  itemKey: string,
  me: UserRow,
) => {
  const [taken] = await ctx.tx
    .select({ by: reservations.reserverId })
    .from(reservations)
    .where(
      and(
        eq(reservations.ownerRef, wardId),
        eq(reservations.itemKey, itemKey),
        isNull(reservations.closedAt),
      ),
    )
    .limit(1);
  // Своя бронь остаётся своей, даже если подопечный сменил вишлист (§5.3).
  if (taken?.by === me.id) return;
  // Купить можно из вишлиста, который видит Санта (§2.9).
  const items = await santaWishesOf(ctx.tx, game, wardId);
  if (!items.some((item) => itemKeyOf(item) === itemKey)) {
    throw notFound("Такого желания нет");
  }
  if (taken) throw conflict("Кто-то уже выбрал этот подарок");
  const inserted = await ctx.tx
    .insert(reservations)
    .values({
      id: `rs_${nanoid(10)}`,
      ownerRef: wardId,
      itemKey,
      reserverId: me.id,
      reserverName: me.name ?? "",
      at: new Date(ctx.clock.now()),
    })
    .onConflictDoNothing()
    .returning({ id: reservations.id });
  // Гонка: кто-то успел в ту же миллисекунду — уникальный индекс открытой брони.
  if (inserted.length === 0) throw conflict("Кто-то уже выбрал этот подарок");
  publishWardReservations(ctx, wardId, me);
};

// Снять открытые брони Санты на вишлисте подопечного, кроме keep (Y05):
// сменил покупку или снял отметку — прежнее желание снова свободно.
const releaseForWard = async (
  ctx: ServerContext,
  wardId: string,
  me: UserRow,
  keep: string | undefined,
) => {
  const released = await ctx.tx
    .delete(reservations)
    .where(
      and(
        eq(reservations.ownerRef, wardId),
        eq(reservations.reserverId, me.id),
        isNull(reservations.closedAt),
        keep === undefined ? undefined : ne(reservations.itemKey, keep),
      ),
    )
    .returning({ id: reservations.id });
  if (released.length > 0) publishWardReservations(ctx, wardId, me);
};

const publishWardReservations = (
  ctx: ServerContext,
  wardId: string,
  me: UserRow,
) =>
  ctx.events.publish(
    {
      type: "db:changed",
      scope: ["reservations", "wishlist"],
      id: wardId,
    },
    [wardId, me.id],
  );

// ── Жеребьёвка по дате (планировщик — B13) ─────────────────────────

// Жеребьёвка по дате не прошла (R08): отметка в игре, тост организатору и
// шаг воронки — один раз. Дальше планировщик игру пропускает, пока она не
// изменится.
const markDrawFailed = async (
  ctx: ServerContext,
  id: string,
  reason: string,
  now: number,
) => {
  const before = await loadGame(ctx.tx, id, { lock: true });
  const failedAt = new Date(now).toISOString();
  const game: StoredGame = {
    ...structuredClone(before),
    drawFailed: { at: failedAt, reason },
  };
  await saveGame(ctx.tx, before, game, now);
  // В боте — без причины: она называет людей из исключений (S05).
  await notifySantaDrawFailed(ctx.tx, game, failedAt, now);
  ctx.events.publish(
    {
      type: "toast",
      text: `Жеребьёвка по дате в «${game.title}» не прошла: ${reason}`,
      forUserId: game.ownerId,
    },
    [game.ownerId],
  );
  await countEvent(ctx.tx, "santa_draw_failed", now, game.ownerId);
  changed(ctx, game);
};

// Игра изменилась (вступили, вышли, убрали, правка) — жеребьёвку по дате
// можно попробовать снова (R08).
const clearDrawFailed = (game: StoredGame) => {
  delete game.drawFailed;
};

// Игры, у которых наступил drawAt, — жеребьёвка. Не вышло (меньше 3,
// исключения) — игра ждёт организатора, ничего не записано. Каждая игра —
// в своей точке сохранения: неудача одной не откатывает остальные.
export const drawDueSantaGames = async (
  ctx: ServerContext,
): Promise<SantaTickResult> => {
  const now = ctx.clock.now();
  const due = await ctx.tx
    .select({ id: santaGames.id })
    .from(santaGames)
    .where(
      and(
        eq(santaGames.status, "gathering"),
        isNotNull(santaGames.drawAt),
        lte(santaGames.drawAt, new Date(now)),
        // Уже не прошла и с тех пор не менялась (R08) — не пробуем.
        isNull(santaGames.drawFailedAt),
      ),
    )
    // Строку держит запрос человека — пропустим до следующего прохода.
    .for("update", { skipLocked: true });
  const drawn: string[] = [];
  const drawnGames: StoredGame[] = [];
  const failed: SantaTickResult["failed"] = [];
  for (const { id } of due) {
    try {
      await ctx.tx.transaction(async (savepoint) => {
        const scoped = { ...ctx, tx: savepoint };
        const before = await loadGame(savepoint, id, { lock: true });
        if (before.status !== "gathering") return;
        const game = structuredClone(before);
        const assignments = await performDraw(scoped, game);
        await saveGame(savepoint, before, game, now);
        await saveAssignments(savepoint, id, assignments);
        await notifySantaDrawn(savepoint, game, now);
        await countEvent(savepoint, "santa_drawn_group", now, game.ownerId);
        await countNamesakes(scoped, game, now, game.ownerId);
        drawn.push(id);
        drawnGames.push(game);
      });
    } catch (error) {
      if (!isApiError(error)) throw error;
      failed.push({ id, reason: error.message });
      await markDrawFailed(ctx, id, error.message, now);
    }
  }
  for (const game of drawnGames) changed(ctx, game);
  return { drawn, failed };
};
