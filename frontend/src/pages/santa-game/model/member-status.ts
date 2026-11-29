import { type SantaMember, memberWishlistStatus } from "@/entities/santa-game";

import { ROUTES } from "@/shared/config";
import { formatPrice } from "@/shared/lib/format";

// Статус строки участника (DESIGN.md §8.8). После жеребьёвки в списке один
// вид статуса — письмо: «✓ вишлист готов» рядом с «письмо не открыто»
// читалось как «письмо не открывала, а вишлист собрала» (UX-аудит X08).
// Вишлист — только до жеребьёвки, по правилу core (Z03): 3 желания в
// бюджете — готов, вишлист есть, но в бюджете меньше — мало, вишлиста нет —
// без вишлиста (T28). Тот же статус — в подсказке «Собери вишлист» и в
// подтверждении жеребьёвки.
export type MemberStatus =
  // «Добавить желание» — у себя: вишлист есть, но всё дороже бюджета (T28).
  | "add-cheaper"
  // «Собрать вишлист» — кнопка в своей строке.
  | "collect"
  | "invited"
  | "letter-opened"
  | "letter-sealed"
  | "no-wishlist"
  | "wishlist-few"
  | "wishlist-ready";

type StatusMember = Pick<
  SantaMember,
  "hasWishlist" | "joined" | "opened" | "wishesInBudget"
>;

// Подсказка «Собери вишлист, чтобы твоему Санте было проще» в моей строке —
// до и после жеребьёвки: Санта выбирает подарок и после неё.
export const needsWishes = (member: StatusMember) =>
  member.joined && memberWishlistStatus(member) !== "ready";

// Вишлист есть, но в бюджете игры ни одного желания: «Собери вишлист» тут
// неправда — человеку нужны желания подешевле (T28).
const allOverBudget = (member: StatusMember) =>
  memberWishlistStatus(member) === "few" && (member.wishesInBudget ?? 0) === 0;

// Подсказка в моей строке (R06, Z03, T28); null — подсказки нет. Текст — по
// состоянию вишлиста (auto-tasks-ux-8 WM03), длина — по short: под ней ещё
// «Санта увидит: …» (auto-tasks-ux-7 WL01) — одна строка на 360 px, что
// делать, говорит кнопка рядом с «Ты».
// - пусто — «Пока пусто» / «Собери вишлист, чтобы твоему Санте было проще»;
// - 1–2 в бюджете — «Мало желаний в бюджете» / «… 2 000 сом — добавь пару»;
// - желания есть, но все дороже — «Ничего в бюджете 2 000 сом» (T28).
export const ownWishesHint = (
  member: StatusMember,
  budget: number,
  { short = false }: { short?: boolean } = {},
): null | string => {
  if (!needsWishes(member)) return null;
  if (allOverBudget(member)) {
    return short
      ? `Ничего в бюджете ${formatPrice(budget)}`
      : `Ничего в бюджете ${formatPrice(budget)} — добавь пару желаний подешевле`;
  }
  if (memberWishlistStatus(member) === "few") {
    return short
      ? "Мало желаний в бюджете"
      : `Мало желаний в бюджете ${formatPrice(budget)} — добавь пару`;
  }
  return short ? "Пока пусто" : "Собери вишлист, чтобы твоему Санте было проще";
};

export const memberStatus = (
  member: StatusMember,
  { drawn, isMe }: { drawn: boolean; isMe: boolean },
): MemberStatus => {
  if (!member.joined) return "invited";
  if (drawn) return member.opened ? "letter-opened" : "letter-sealed";
  const wishlist = memberWishlistStatus(member);
  if (isMe && wishlist !== "ready") {
    return allOverBudget(member) ? "add-cheaper" : "collect";
  }
  if (wishlist === "ready") return "wishlist-ready";
  return wishlist === "few" ? "wishlist-few" : "no-wishlist";
};

// Мой выбранный вишлист в игре (spec-multi-wishlists §4.8): приходит только
// мне и только при двух вишлистах и больше (SantaMe.wishlist).
type ChosenWishlist = { id: string; name: string } | null | undefined;

// Куда ведут «Собрать вишлист» и «Добавить желание» (T28): выбран вишлист —
// в него, иначе — в ленту подарков, как раньше.
export const ownWishesHref = (wishlist: ChosenWishlist): string =>
  wishlist
    ? `${ROUTES.WISHLIST}?list=${encodeURIComponent(wishlist.id)}`
    : ROUTES.GIFTS;

// Строка «Санта увидит: „Новый год“» под моим именем и тост после смены.
export const santaSeesLine = (name: string) => `Санта увидит: «${name}»`;
// Выбрал пустой вишлист (WM03) — так и говорим: Санте не из чего выбрать.
export const santaSeesToast = (name: string, empty = false) =>
  empty ? `Санта увидит «${name}» — там пока пусто` : `Санта увидит «${name}»`;

// Подпись в шторке смены после жеребьёвки: письмо уже у Санты.
export const SANTA_SEES_AFTER_DRAW =
  "Твой Санта уже видит письмо. Он увидит новый вишлист";
