import {
  type ImportantDateView,
  type Occasion,
  type User,
  type Wishlist,
  sameWishlistName,
  showListName,
} from "@/shared/api";
import { FIXED_OCCASION_DATES } from "@/shared/config";
import {
  formatBirthday,
  occasionLabel,
  occasionUnderName,
} from "@/shared/lib/format";

// Шаги шторки отправки (DESIGN.md §8.4).
export type ShareStep =
  "calendar" | "is-birthday" | "name" | "send" | "what" | "when";

export type WhenIcon = "birthday" | "important" | "march_8" | "new_year";

export type WhenOption = {
  // До ближайшего наступления, в днях: ближайшая дата — первой.
  daysLeft: number;
  icon: WhenIcon;
  key: string;
  label: string;
  occasion: Occasion;
};

const pad = (value: number) => String(value).padStart(2, "0");

// "MM-DD" сегодняшнего дня по часам демо.
export const todayKey = (now: number) => {
  const date = new Date(now);
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

// Дней до ближайшего "MM-DD" (сегодня — 0). 29 февраля в невисокосный год —
// 28-е, как на сервере (TECH_SPEC §6 «Даты и напоминания»).
export const daysUntil = (monthDay: string, now: number): number => {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const [month = 1, day = 1] = monthDay.split("-").map(Number);
  const at = (year: number) => {
    const leap = new Date(year, 1, 29).getMonth() === 1;
    return new Date(
      year,
      month - 1,
      month === 2 && day === 29 && !leap ? 28 : day,
    );
  };
  let next = at(today.getFullYear());
  if (next < today) next = at(today.getFullYear() + 1);
  return Math.round((next.getTime() - today.getTime()) / 86_400_000);
};

// Праздник, который вишлист назван сам (spec-multi-wishlists §4.5): у
// вишлиста «Новый год» первым стоит «Новый год, 31 декабря».
const HOLIDAY_NAMES: ReadonlyArray<{ icon: WhenIcon; name: string }> = [
  { name: "Новый год", icon: "new_year" },
  { name: "8 Марта", icon: "march_8" },
];

// Варианты шага «К какому дню друзьям готовить подарки?» (DESIGN.md §8.4):
// свой день рождения, сохранённые значимые даты, Новый год и 8 Марта —
// ближайшая первой. listName — название отправляемого вишлиста: праздник с
// тем же названием встаёт первым.
export const whenOptions = (
  me: Pick<User, "birthday"> | undefined,
  dates: ImportantDateView[],
  now: number,
  listName?: string,
): WhenOption[] => {
  const options: WhenOption[] = [];
  if (me?.birthday) {
    options.push({
      key: "birthday",
      icon: "birthday",
      label: `Мой день рождения, ${formatBirthday(me.birthday)}`,
      occasion: { kind: "birthday" },
      daysLeft: daysUntil(me.birthday, now),
    });
  }
  for (const date of dates) {
    options.push({
      key: date.id,
      icon: "important",
      label: `${date.title}, ${formatBirthday(date.date)}`,
      occasion: { kind: "important", dateId: date.id },
      daysLeft: daysUntil(date.date, now),
    });
  }
  options.push(
    {
      key: "new_year",
      icon: "new_year",
      label: `Новый год, ${formatBirthday(FIXED_OCCASION_DATES.new_year)}`,
      occasion: { kind: "new_year" },
      daysLeft: daysUntil(FIXED_OCCASION_DATES.new_year, now),
    },
    {
      key: "march_8",
      icon: "march_8",
      label: "8 Марта",
      occasion: { kind: "march_8" },
      daysLeft: daysUntil(FIXED_OCCASION_DATES.march_8, now),
    },
  );
  const holiday =
    listName &&
    HOLIDAY_NAMES.find((entry) => sameWishlistName(entry.name, listName))?.icon;
  return options.sort(
    (a, b) =>
      Number(b.icon === holiday) - Number(a.icon === holiday) ||
      a.daysLeft - b.daysLeft,
  );
};

// С какого шага открыть шторку (spec-multi-wishlists §4.5):
//   повод из напоминания — сразу отправка (DESIGN.md §7 ReminderBanner);
//   у вишлиста повод уже есть, а вишлистов несколько — тоже сразу отправка,
//     как «повторная отправка»: повод у каждого свой и уже выбран;
//   иначе — «К какому дню…». С одним «Общим» — как раньше.
export const initialShareStep = ({
  fromReminder,
  hasOccasion,
  hasManyLists,
}: {
  fromReminder: boolean;
  hasManyLists: boolean;
  hasOccasion: boolean;
}): ShareStep =>
  fromReminder || (hasManyLists && hasOccasion) ? "send" : "when";

// Шаг на экране (UX-аудит WL06): нет имени — сначала имя; человек сам
// перешёл на шаг (chosen) — он; иначе — по данным вишлиста прямо сейчас
// (initialShareStep): повод мог прийти позже открытия шторки, а после шага
// имени у вишлиста с поводом — сразу отправка.
export const shareStepOf = ({
  chosen,
  needsName,
  ...initial
}: Parameters<typeof initialShareStep>[0] & {
  chosen: null | ShareStep;
  needsName: boolean;
}): ShareStep => {
  if (needsName) return "name";
  return chosen ?? initialShareStep(initial);
};

// Текст для чата — «Поделиться» и «Скопировать» (UX-аудит WL11): у
// названного вишлиста — с названием, иначе друг не поймёт, какой это.
// Название совпало с поводом — повод не повторяем, как на открытке (NG05,
// ux-8 NH04 / WM04): «Мой вишлист «Новый год», 31 декабря». occasion — без
// «Без даты» (just_because).
export const shareMessageText = (
  listName: string | undefined,
  occasion: Parameters<typeof occasionLabel>[0],
  now: number,
) => {
  const head = listName ? `Мой вишлист «${listName}»` : "Мой вишлист";
  const full = occasion ? occasionLabel(occasion, now) : "";
  const under = occasion ? occasionUnderName(listName, occasion, now) : "";
  const line =
    under === full ? (full ? ` ${full}` : "") : under ? `, ${under}` : "";
  return `${head}${line}. Выбери, что подарить, — я не узнаю, кто что выбрал`;
};

// Название отправляемого вишлиста на шаге отправки (§4.5): строка над
// поводом «Вишлист „День рождения“» и строка на мини-открытке. У
// непереименованного «Общего» названия нет — строк нет. Название — свободный
// текст: в «ёлочках», не склоняем (DESIGN.md §8.4, §9).
export const shareListName = (
  list: Pick<Wishlist, "isDefault" | "name"> | undefined,
): string | undefined => (list && showListName(list) ? list.name : undefined);

export const shareListLabel = (listName: string) => `Вишлист «${listName}»`;

// Строка над поводом — для владельца, не для гостя (T30, 3.16): при двух
// вишлистах и больше она называет и главный «Мои желания», иначе не
// проверить, что уходит нужный. Открытка и текст для чата — как увидят
// гости: у «Мои желания» без названия (shareListName).
export const shareLabelName = (
  list: Pick<Wishlist, "isDefault" | "name"> | undefined,
  hasManyLists: boolean,
): string | undefined =>
  hasManyLists && list ? list.name : shareListName(list);

// Ключ отметки «что было при отправке» (G06): у каждого вишлиста своя
// отправка — «userId:wishlistId» (§4.5). Вишлист неизвестен (старый ответ
// без wishlist) — прежний ключ «userId».
export const sentKey = (userId: string, list?: Pick<Wishlist, "id">) =>
  list ? `${userId}:${list.id}` : userId;

// Отпечаток последней отправки этого вишлиста. Старое значение под
// «userId» — отправка до нескольких вишлистов, то есть «Общего»: читается
// только им.
export const sentSignatureOf = (
  sent: Readonly<Record<string, string>>,
  userId: string,
  list?: Pick<Wishlist, "id" | "isDefault">,
): string | undefined => {
  const own = sent[sentKey(userId, list)];
  if (own !== undefined || !list) return own;
  return list.isDefault ? sent[userId] : undefined;
};

// Дата из календаря уже известна — день рождения, значимая дата или
// праздник: повод без лишних вопросов. null — новая дата.
export const knownOccasionFor = (
  monthDay: string,
  me: Pick<User, "birthday"> | undefined,
  dates: ImportantDateView[],
): null | Occasion => {
  if (me?.birthday === monthDay) return { kind: "birthday" };
  const saved = dates.find((date) => date.date === monthDay);
  if (saved) return { kind: "important", dateId: saved.id };
  if (monthDay === FIXED_OCCASION_DATES.new_year) return { kind: "new_year" };
  if (monthDay === FIXED_OCCASION_DATES.march_8) return { kind: "march_8" };
  return null;
};

// После выбора в календаре: известная дата — сразу к отправке; день
// рождения ещё не знаем — спросить «Это твой день рождения?»; иначе —
// «Что за повод?» (DESIGN.md §8.4, шаги 3 и 3б).
export const stepAfterCalendar = (
  monthDay: string,
  me: Pick<User, "birthday"> | undefined,
  dates: ImportantDateView[],
): ShareStep => {
  if (knownOccasionFor(monthDay, me, dates)) return "send";
  return me?.birthday ? "what" : "is-birthday";
};

// "YYYY-MM-DD" ближайшего наступления "MM-DD".
export const nextDateOf = (monthDay: string, now: number) => {
  // Календарной арифметикой, а не «+ N × 24 ч»: при переходе на летнее
  // время сутки бывают 23 или 25 часов (ревью этапа 7).
  const today = new Date(now);
  const date = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() + daysUntil(monthDay, now),
  );
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

// Повод так, как его увидят гости (дата и готовый повод), — для шага
// отправки, пока сервер его ещё не вернул (повод из напоминания).
export const displayOccasion = (
  occasion: Occasion,
  me: Pick<User, "birthday"> | undefined,
  dates: ImportantDateView[],
  now: number,
): Occasion => {
  if (occasion.kind === "birthday" && me?.birthday) {
    return { ...occasion, date: nextDateOf(me.birthday, now) };
  }
  if (occasion.kind === "important") {
    const saved = dates.find((date) => date.id === occasion.dateId);
    if (saved) {
      return { ...occasion, preset: saved.preset, date: saved.nextDate };
    }
  }
  return occasion;
};

// Отпечаток вишлиста для «изменился после отправки» (UX-аудит G06): какие
// желания в «Хочу». Добавили, удалили или перенесли в «Подарили» — отпечаток
// другой; порядок и заметки ссылку не портят — их не считаем.
export const wishlistSignature = (
  items: ReadonlyArray<{ id: string; status: "active" | "given" }>,
): string =>
  items
    .filter((item) => item.status === "active")
    .map((item) => item.id)
    .sort()
    .join(",");

// Карточка напоминания о своей дате после отправки (G06):
//   hidden — вишлист не менялся с последней отправки: просить ещё раз не о чем;
//   stale — менялся, а ссылка — снимок (local, lan): друзья по старой ссылке
//     видят прежний вишлист, нужна новая;
//   default — с этого устройства не отправляли или ссылка живая (remote).
export type SentReminder = "default" | "hidden" | "stale";

export const sentReminder = ({
  current,
  sent,
  snapshotLinks,
}: {
  current: string;
  // Отпечаток последней отправки; undefined — не отправляли.
  sent: string | undefined;
  snapshotLinks: boolean;
}): SentReminder => {
  if (sent === undefined) return "default";
  if (sent === current) return "hidden";
  return snapshotLinks ? "stale" : "default";
};
