// Схема PostgreSQL (BACKEND.md §4.2). Каталог в базе не храним (§8):
// product_id и activity_id — без внешних ключей. Вложенное, что не ищем и не
// меняем по частям, — jsonb. То, что меняют несколько человек одновременно, —
// отдельные строки: участники, свайпы и голоса плана, участники и пары Санты,
// брони.
//
// Миграции после первого деплоя в prod — только добавляющие (§4.2).
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigserial,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer }>({
  dataType: () => "bytea",
});

// Время — timestamptz, в ответах — ISO-строки (§4.1).
const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();

// Перечисления — текст с CHECK, а не enum PostgreSQL: новое значение —
// добавляющая миграция без ALTER TYPE (§4.2).
const oneOf = (column: string, values: readonly string[]) =>
  sql.raw(`${column} in (${values.map((value) => `'${value}'`).join(", ")})`);

// «ММ-ДД»: день рождения и значимые даты без года.
const monthDay = (column: string) =>
  sql.raw(`${column} ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'`);

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    avatarColor: text("avatar_color").notNull(),
    birthday: text("birthday"),
    interests: text("interests")
      .array()
      .notNull()
      .default(sql`'{}'`),
    mutedInterests: text("muted_interests")
      .array()
      .notNull()
      .default(sql`'{}'`),
    audience: text("audience").notNull().default("all"),
    taste: jsonb("taste"),
    seenHints: text("seen_hints")
      .array()
      .notNull()
      .default(sql`'{}'`),
    dismissedReminders: text("dismissed_reminders")
      .array()
      .notNull()
      .default(sql`'{}'`),
    createdAt: createdAt(),
    // Откуда пришёл профиль (Q01): feed, wishlist_link, reservation…
    // Служебное поле воронки, уходит вместе со строкой.
    createdVia: text("created_via"),
    // Свой профиль команды (Q03): его шаги воронка не считает — staging
    // гоняют свои телефоны, а без id в счётчиках их потом не отделить.
    funnelInternal: boolean("funnel_internal").notNull().default(false),
    // Удалённый профиль (§3.4): строка остаётся без имени, чтобы чужие планы
    // и игры показывали «Удалённый профиль».
    deletedAt: at("deleted_at"),
    // Шаги воронки, которые человек уже прошёл (auto-tasks P09): счётчик в
    // funnel_daily растёт только при первом шаге. Живёт в профиле и
    // удаляется вместе с ним.
    funnelSteps: text("funnel_steps")
      .array()
      .notNull()
      .default(sql`'{}'`),
    // Последний день по Бишкеку, когда человек заходил (M06): сменился —
    // +1 к active_day в funnel_daily. Только день, не время.
    lastActiveDay: date("last_active_day"),
    // Главный вишлист (spec-multi-wishlists §2.3): сюда летят «Хочу» из
    // ленты. Пусто или вишлист удалён — главный «Общий».
    activeWishlistId: text("active_wishlist_id").references(
      (): AnyPgColumn => wishlists.id,
      { onDelete: "set null" },
    ),
  },
  () => [
    check("users_birthday_format", monthDay("birthday")),
    check("users_audience", oneOf("audience", ["all", "female", "male"])),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Только SHA-256 токена, сам токен у клиента (§3.2).
    tokenHash: bytea("token_hash").notNull(),
    createdAt: createdAt(),
    lastUsedAt: at("last_used_at").notNull().defaultNow(),
    revokedAt: at("revoked_at"),
    userAgent: varchar("user_agent", { length: 200 }),
  },
  (table) => [
    uniqueIndex("sessions_token_hash").on(table.tokenHash),
    index("sessions_user_id").on(table.userId),
  ],
);

export const identities = pgTable(
  "identities",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    subject: text("subject").notNull(),
    createdAt: createdAt(),
    // Уведомления ботом (auto-tasks-pm-4 S10). chat_id — id аккаунта
    // Telegram (claim id токена, не sub: sub у OIDC — свой номер, писать на
    // него нельзя). Нет — бот этому человеку не пишет.
    chatId: text("chat_id"),
    // «Сообщения от бота в Telegram» в профиле.
    botMessages: boolean("bot_messages").notNull().default(true),
    // Telegram ответил 403 (бота заблокировали, писать нельзя) — больше не
    // шлём, пока человек снова не войдёт через Telegram или не включит
    // переключатель.
    botBlockedAt: at("bot_blocked_at"),
  },
  (table) => [
    primaryKey({ columns: [table.provider, table.subject] }),
    index("identities_user_id").on(table.userId),
    check("identities_provider", oneOf("provider", ["telegram"])),
  ],
);

// Дружба — две строки, в обе стороны (§4.3).
export const friendships = pgTable(
  "friendships",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    friendId: text("friend_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.friendId] }),
    index("friendships_friend_id").on(table.friendId),
    check(
      "friendships_source",
      oneOf("source", ["plan", "santa", "wishlist_link"]),
    ),
    check("friendships_not_self", sql`user_id <> friend_id`),
  ],
);

export const importantDates = pgTable(
  "important_dates",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    preset: text("preset"),
    label: text("label"),
    autoNumber: integer("auto_number").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("important_dates_owner_id").on(table.ownerId),
    check("important_dates_date_format", monthDay("date")),
  ],
);

export const productSwipes = pgTable(
  "product_swipes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productId: text("product_id").notNull(),
    decision: text("decision").notNull(),
    // "self" или "pick:<id>" (§4.2).
    contextKey: text("context_key").notNull(),
    pickRequestId: text("pick_request_id"),
    variantChoice: jsonb("variant_choice"),
    // Куда лёг «Хочу» (spec-multi-wishlists §3.4): оттуда его убирают
    // «Вернуть» и «Мимо». Нет — из главного. Без внешнего ключа: вишлист
    // удаляют, история свайпов остаётся.
    wishlistId: text("wishlist_id"),
    at: at("at").notNull(),
    // Порядок записи (B06): по нему считается вкус и выбирается свайп для
    // «Вернуть». Время для этого не годится: два свайпа одной миллисекунды
    // (двойной тап, подставные часы в тестах) неразличимы. Повторный свайп
    // берёт новый номер — он «последний».
    seq: bigserial("seq", { mode: "number" }).notNull(),
  },
  (table) => [
    // Повторный свайп той же карточки в том же контексте заменяет прежний:
    // запись — через upsert по этому ключу.
    uniqueIndex("product_swipes_user_context_product").on(
      table.userId,
      table.contextKey,
      table.productId,
    ),
    index("product_swipes_user_context_seq").on(
      table.userId,
      table.contextKey,
      table.seq,
    ),
    check(
      "product_swipes_decision",
      oneOf("decision", ["like", "superlike", "pass"]),
    ),
  ],
);

// Вишлисты человека, как плейлисты (spec-multi-wishlists §2.1): «Общий»
// (is_default) есть у каждого профиля — создаётся вместе с ним, удалить его
// нельзя; остальные человек создаёт сам. Повод, сообщение и подсказка
// «Возможно, тебе подарили это» — у каждого вишлиста свои.
export const wishlists = pgTable(
  "wishlists",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    occasion: jsonb("occasion"),
    message: text("message"),
    dismissedGivenHintFor: text("dismissed_given_hint_for"),
    createdAt: createdAt(),
    // Порядок в ряду: «Общий» первым, дальше по созданию (§2.1).
    seq: bigserial("seq", { mode: "number" }).notNull(),
  },
  (table) => [
    // Ровно один «Общий» у человека.
    uniqueIndex("wishlists_owner_default")
      .on(table.ownerId)
      .where(sql`is_default`),
    // Название уникально без учёта регистра (§2.1).
    uniqueIndex("wishlists_owner_name").on(
      table.ownerId,
      sql`lower(${table.name})`,
    ),
    index("wishlists_owner_id").on(table.ownerId, table.seq),
    check("wishlists_name_length", sql`char_length(name) between 1 and 40`),
  ],
);

export const wishlistItems = pgTable(
  "wishlist_items",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sourceKind: text("source_kind").notNull(),
    productId: text("product_id"),
    custom: jsonb("custom"),
    priority: text("priority").notNull().default("normal"),
    sortOrder: integer("sort_order").notNull(),
    variantChoice: jsonb("variant_choice"),
    note: text("note"),
    status: text("status").notNull().default("active"),
    given: jsonb("given"),
    addedAt: at("added_at").notNull(),
    // «Удалить» → 10 минут на «Вернуть», потом фоновая чистка (B07).
    deletedAt: at("deleted_at"),
    // Вишлист строки (spec-multi-wishlists §2.4). Nullable, чтобы миграция
    // 0015 была добавляющей; код пишет его всегда, NOT NULL — отдельным
    // релизом. Пусто — строка в «Общем».
    wishlistId: text("wishlist_id").references(() => wishlists.id, {
      onDelete: "cascade",
    }),
    // Копия своего желания: id исходного — ключ брони один на все копии.
    originId: text("origin_id"),
  },
  (table) => [
    index("wishlist_items_owner_status_order").on(
      table.ownerId,
      table.status,
      table.sortOrder,
    ),
    // Один товар — одно живое желание в вишлисте; в разных вишлистах —
    // копии (§2.4). До 0015 — один на человека (owner_id, product_id).
    uniqueIndex("wishlist_items_list_product_active")
      .on(table.wishlistId, table.productId)
      .where(sql`status = 'active' and deleted_at is null`),
    index("wishlist_items_list_status_order").on(
      table.wishlistId,
      table.status,
      table.sortOrder,
    ),
    check(
      "wishlist_items_source_kind",
      oneOf("source_kind", ["product", "custom"]),
    ),
    check("wishlist_items_priority", oneOf("priority", ["normal", "top"])),
    check("wishlist_items_status", oneOf("status", ["active", "given"])),
    check(
      "wishlist_items_source",
      sql`(source_kind = 'product' and product_id is not null) or (source_kind = 'custom' and custom is not null)`,
    ),
  ],
);

// Настройки человека: порог отправки и «Не показывать мне даже это».
// occasion, message и dismissed_given_hint_for с 0015 живут в wishlists:
// код их больше не читает и не пишет, колонки удалим отдельным релизом.
export const wishlistMeta = pgTable("wishlist_meta", {
  ownerId: text("owner_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  occasion: jsonb("occasion"),
  message: text("message"),
  hideReservationCount: boolean("hide_reservation_count")
    .notNull()
    .default(false),
  shareUnlockedAt: at("share_unlocked_at"),
  dismissedGivenHintFor: text("dismissed_given_hint_for"),
});

export const reservations = pgTable(
  "reservations",
  {
    id: text("id").primaryKey(),
    // Обычно id пользователя; для старых длинных ссылок — "ext:<id снимка>"
    // (§6.4), поэтому без внешнего ключа.
    ownerRef: text("owner_ref").notNull(),
    itemKey: text("item_key").notNull(),
    reserverId: text("reserver_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reserverName: text("reserver_name").notNull(),
    at: at("at").notNull(),
    closedAt: at("closed_at"),
  },
  (table) => [
    // Гонку двух броней одного подарка решает этот индекс (§2.6): вторая
    // открытая бронь того же желания падает → CONFLICT.
    uniqueIndex("reservations_owner_item_open")
      .on(table.ownerRef, table.itemKey)
      .where(sql`closed_at is null`),
    index("reservations_owner_ref").on(table.ownerRef),
    index("reservations_reserver_id").on(table.reserverId),
  ],
);

export const shareLinks = pgTable(
  "share_links",
  {
    code: text("code").primaryKey(),
    kind: text("kind").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetId: text("target_id").notNull(),
    createdAt: createdAt(),
    revokedAt: at("revoked_at"),
  },
  (table) => [
    // Одна живая ссылка на вишлист, план, игру (§6.2).
    uniqueIndex("share_links_kind_target_live")
      .on(table.kind, table.targetId)
      .where(sql`revoked_at is null`),
    check(
      "share_links_kind",
      oneOf("kind", [
        "wishlist",
        "pick_request",
        "pick_answer",
        "plan",
        "santa",
      ]),
    ),
  ],
);

export const pickRequests = pgTable(
  "pick_requests",
  {
    id: text("id").primaryKey(),
    fromUserId: text("from_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    toName: text("to_name"),
    filters: jsonb("filters").notNull(),
    hidePrices: boolean("hide_prices").notNull().default(false),
    occasion: jsonb("occasion"),
    message: text("message"),
    createdAt: createdAt(),
  },
  (table) => [index("pick_requests_from_user_id").on(table.fromUserId)],
);

export const pickAnswers = pgTable(
  "pick_answers",
  {
    requestId: text("request_id")
      .notNull()
      .references(() => pickRequests.id, { onDelete: "cascade" }),
    byUserId: text("by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    picks: jsonb("picks").notNull(),
    answeredAt: at("answered_at").notNull(),
  },
  // Один ответ на друга: повтор заменяет (§4.4).
  (table) => [primaryKey({ columns: [table.requestId, table.byUserId] })],
);

// Своё занятие: поля Activity — одним jsonb (их не ищут и не меняют по
// частям), отдельно — автор и фото.
export const customActivities = pgTable(
  "custom_activities",
  {
    id: text("id").primaryKey(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activity: jsonb("activity").notNull(),
    imageKey: text("image_key"),
    createdAt: createdAt(),
  },
  (table) => [index("custom_activities_created_by").on(table.createdBy)],
);

export const plans = pgTable(
  "plans",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(),
    deadline: at("deadline"),
    status: text("status").notNull(),
    matchRule: text("match_rule").notNull().default("all"),
    filters: jsonb("filters").notNull(),
    deck: text("deck").array().notNull(),
    customActivityIds: text("custom_activity_ids")
      .array()
      .notNull()
      .default(sql`'{}'`),
    decision: jsonb("decision"),
    // Организатор показал итоги, не дождавшись всех (auto-tasks P04).
    closedEarly: boolean("closed_early").notNull().default(false),
    // Итоги открыла дата «До даты», а долистали не все (Y02).
    timedOut: boolean("timed_out").notNull().default(false),
    // Шаги воронки, уже засчитанные этому плану (Q02): «Отменить решение»
    // и снова «Решено» — всё ещё одна компания.
    funnelSteps: text("funnel_steps")
      .array()
      .notNull()
      .default(sql`'{}'`),
    createdAt: createdAt(),
    // Порядок создания: «новые сверху» при равном времени (B10).
    seq: bigserial("seq", { mode: "number" }).notNull(),
  },
  (table) => [
    // Для планировщика: «До даты» с наступившим дедлайном (B13).
    index("plans_status_deadline").on(table.status, table.deadline),
    check("plans_mode", oneOf("mode", ["live", "deadline"])),
    check(
      "plans_status",
      oneOf("status", ["lobby", "swiping", "results", "decided"]),
    ),
    check("plans_match_rule", oneOf("match_rule", ["all", "majority"])),
    check("plans_deadline_mode", sql`mode = 'live' or deadline is not null`),
  ],
);

// Участник остаётся строкой и после удаления своего профиля (§3.4): профиль
// не удаляется физически (users.deleted_at), поэтому внешний ключ без
// каскада — его обезличивает код.
export const planParticipants = pgTable(
  "plan_participants",
  {
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    ready: boolean("ready").notNull().default(false),
    finished: boolean("finished").notNull().default(false),
    joinedAt: at("joined_at").notNull(),
    // Порядок участников: организатор, позванные, вступившие (B10).
    seq: bigserial("seq", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.planId, table.userId] }),
    index("plan_participants_user_id").on(table.userId),
  ],
);

export const planSwipes = pgTable(
  "plan_swipes",
  {
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activityId: text("activity_id").notNull(),
    decision: text("decision").notNull(),
    at: at("at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.planId, table.userId, table.activityId] }),
    check("plan_swipes_decision", oneOf("decision", ["like", "pass"])),
  ],
);

export const planVotes = pgTable(
  "plan_votes",
  {
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activityId: text("activity_id").notNull(),
  },
  // Один голос на человека: повтор заменяет.
  (table) => [primaryKey({ columns: [table.planId, table.userId] })],
);

export const santaGames = pgTable(
  "santa_games",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    budget: integer("budget").notNull(),
    exchangeDate: date("exchange_date").notNull(),
    // Жеребьёвка по дате — планировщик сервера (B13); нет — вручную.
    drawAt: at("draw_at"),
    status: text("status").notNull().default("gathering"),
    exclusions: jsonb("exclusions")
      .notNull()
      .default(sql`'[]'::jsonb`),
    drawnAt: at("drawn_at"),
    // Жеребьёвка по дате не прошла (R08): планировщик больше не пробует,
    // пока игра не изменилась (вступили, вышли, правка).
    drawFailedAt: at("draw_failed_at"),
    drawFailedReason: text("draw_failed_reason"),
    // Кого организатор убрал из игры (Q05): снова вступить не могут.
    removedIds: text("removed_ids")
      .array()
      .notNull()
      .default(sql`'{}'`),
    // Снимок готовности при жеребьёвке (M04): только числа — members,
    // invitedDropped, withWishlist, enoughInBudget. Пишется один раз.
    drawSnapshot: jsonb("draw_snapshot"),
    // Сколько раз приглашение в игру открыли без профиля (auto-tasks-
    // metrics-3 M22): только число, без id, — повторные открытия одного
    // человека не различаются.
    inviteOpensAnon: integer("invite_opens_anon").notNull().default(0),
    createdAt: createdAt(),
    // Порядок создания: «новые сверху» при равном времени (B11).
    seq: bigserial("seq", { mode: "number" }).notNull(),
  },
  (table) => [
    index("santa_games_status_draw_at").on(table.status, table.drawAt),
    check("santa_games_status", oneOf("status", ["gathering", "drawn"])),
    check("santa_games_budget", sql`budget >= 0`),
  ],
);

export const santaMembers = pgTable(
  "santa_members",
  {
    gameId: text("game_id")
      .notNull()
      .references(() => santaGames.id, { onDelete: "cascade" }),
    // Как участник плана: строка остаётся после удаления профиля (§3.4).
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    state: text("state").notNull().default("invited"),
    openedAt: at("opened_at"),
    boughtAt: at("bought_at"),
    joinedAt: at("joined_at"),
    // Какой вишлист видит Санта этого участника (spec §2.9). Пусто или
    // вишлист удалён — «Общий».
    wishlistId: text("wishlist_id").references(() => wishlists.id, {
      onDelete: "set null",
    }),
    // Сколько желаний подопечного этого участника было в бюджете, когда он
    // вскрыл письмо (auto-tasks-metrics-2 M14): только число, для отчёта
    // пилота. Повторное вскрытие не меняет, новое письмо после «Убрать» —
    // перезаписывает.
    wardInBudgetAtOpen: smallint("ward_in_budget_at_open"),
    // Когда участник сменил вишлист, который видит его Санта, после
    // жеребьёвки (сам или удалив выбранный, auto-tasks-ux-7 OR07): в письме
    // Санты — «Вишлист обновлён <дата>». Пусто — не менял.
    wishlistChangedAt: at("wishlist_changed_at"),
    // Когда организатор позвал кнопкой из «Друзей» (metrics-3 M22): остаётся
    // и после вступления. Пусто — пришёл по ссылке (или позван до 0018).
    invitedAt: at("invited_at"),
    // Какую идею из письма купил Санта (T32): id товара каталога, только при
    // bought_at. Свободного текста нет — id ничего личного не несёт. Видит
    // только сам Санта (SantaMe.ideaProductId), в отчёте пилота — число.
    boughtIdeaId: text("bought_idea_id"),
    // Порядок участников: организатор, позванные, вступившие (B11).
    seq: bigserial("seq", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.userId] }),
    index("santa_members_user_id").on(table.userId),
    check("santa_members_state", oneOf("state", ["invited", "joined"])),
  ],
);

// Кто с профилем открыл приглашение в игру (auto-tasks-metrics-3 M22):
// первое открытие, раз на игру и человека. Нужна отчёту пилота — «открыли и
// не вступили» без id; уходит вместе с профилем и игрой.
export const santaInviteOpens = pgTable(
  "santa_invite_opens",
  {
    gameId: text("game_id")
      .notNull()
      .references(() => santaGames.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    openedAt: at("opened_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.userId] }),
    index("santa_invite_opens_user_id").on(table.userId),
  ],
);

// Пары читает только функция «мой подопечный» (§4.6, п. 2).
export const santaAssignments = pgTable(
  "santa_assignments",
  {
    gameId: text("game_id")
      .notNull()
      .references(() => santaGames.id, { onDelete: "cascade" }),
    santaId: text("santa_id")
      .notNull()
      .references(() => users.id),
    wardId: text("ward_id")
      .notNull()
      .references(() => users.id),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.santaId] }),
    // У одного подопечного не бывает двух Сант.
    uniqueIndex("santa_assignments_game_ward").on(table.gameId, table.wardId),
    check("santa_assignments_not_self", sql`santa_id <> ward_id`),
  ],
);

// Кто какой вишлист открывал по короткой ссылке (UX-аудит X03): гость,
// собравший свой вишлист, найдёт вишлист друга в «Открывал по ссылке».
// Одна строка на пару «кто — чей», последнее открытие.
export const wishlistViews = pgTable(
  "wishlist_views",
  {
    viewerId: text("viewer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    openedAt: at("opened_at").notNull(),
    // Какой вишлист открывали последним (spec §3.5).
    wishlistId: text("wishlist_id"),
  },
  (table) => [primaryKey({ columns: [table.viewerId, table.ownerId] })],
);

export const uploads = pgTable(
  "uploads",
  {
    key: text("key").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mime: text("mime").notNull(),
    bytes: integer("bytes").notNull(),
    createdAt: createdAt(),
  },
  (table) => [index("uploads_owner_id").on(table.ownerId)],
);

// Воронка по дням (auto-tasks P09): только день, шаг и число — ни id, ни
// имён, ни кодов ссылок. Цель демо — увидеть, где люди отваливаются.
export const funnelDaily = pgTable(
  "funnel_daily",
  {
    // День по календарю Бишкека (§2.5).
    day: date("day").notNull(),
    step: text("step").notNull(),
    count: integer("count").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.day, table.step] })],
);

// Ответы с ошибкой по дням (auto-tasks-metrics-1 M05) — как funnel_daily:
// только код и число, без маршрутов и id. Переживают перезапуск процесса.
// internal — сколько из них у своих профилей и репетиции (M01).
// HEALTH_503 — сколько раз /v1/health ответил 503 (база недоступна).
export const errorsDaily = pgTable(
  "errors_daily",
  {
    // День по календарю Бишкека (§2.5).
    day: date("day").notNull(),
    code: text("code").notNull(),
    count: integer("count").notNull().default(0),
    internal: integer("internal").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.day, table.code] })],
);

// Очередь уведомлений ботом (auto-tasks-pm-4 S10). Ставит обработчик или
// планировщик в той же транзакции, что и событие; отправляет планировщик.
// dedupe_key — одна запись на событие и человека: повтор не отправится.
// В тексте — только название игры или плана, без имён: сообщение видно на
// заблокированном экране. Кому кто дарит, здесь нет.
export const NOTIFICATION_KINDS = [
  "santa_drawn",
  "santa_new_letter",
  "santa_draw_failed",
  "santa_draw_tomorrow",
  "santa_exchange_soon",
  "plan_results",
] as const;

export const notifications = pgTable(
  "notifications",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    // Игра или план — для кнопки «Открыть».
    refId: text("ref_id").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    text: text("text").notNull(),
    createdAt: createdAt(),
    // Когда пробовать: null — больше не пробуем (отправлено или сдались).
    nextAt: at("next_at").defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    sentAt: at("sent_at"),
    // Почему не ушло: blocked, disabled, no_chat, http_500… — без токена и
    // без текста ответа Telegram.
    error: text("error"),
  },
  (table) => [
    uniqueIndex("notifications_dedupe_key").on(table.dedupeKey),
    index("notifications_next_at").on(table.nextAt),
    index("notifications_user_id").on(table.userId),
    check("notifications_kind", oneOf("kind", NOTIFICATION_KINDS)),
  ],
);
