import type { Occasion, Reminder, WishlistSummary } from "@/shared/api";
import { formatDayMonth, pluralize } from "@/shared/lib/format";

const DAYS = ["день", "дня", "дней"] as const;

// «Через 26 дней», а за день и в сам день — «Завтра» и «Сегодня»: «через
// 1 день» и «через 0 дней» так никто не говорит (DESIGN.md §7 ReminderBanner).
export const reminderWhen = (daysLeft: number): string => {
  if (daysLeft <= 0) return "Сегодня";
  if (daysLeft === 1) return "Завтра";
  return `Через ${pluralize(daysLeft, DAYS)}`;
};

// Текст баннера: «Через 26 дней твой день рождения» — дата своего дня
// рождения человеку не нужна; «Через 26 дней — Годовщина, 2 июня» — у
// значимой даты название и дата, потому что название бывает «Значимая дата 1».
// label приходит с сервера: «твой день рождения» или название даты.
export const reminderText = (
  reminder: Pick<Reminder, "date" | "daysLeft" | "kind" | "label">,
): string => {
  // Новый год (P06): «До Нового года 30 дней», а в сам день — «Сегодня Новый
  // год».
  if (reminder.kind === "new_year") {
    return reminder.daysLeft <= 0
      ? "Сегодня Новый год"
      : `До Нового года ${pluralize(reminder.daysLeft, DAYS)}`;
  }
  const when = reminderWhen(reminder.daysLeft);
  if (reminder.kind === "birthday") return `${when} ${reminder.label}`;
  const date = formatDayMonth(reminder.date);
  return `${when} — ${[reminder.label, date].filter(Boolean).join(", ")}`;
};

// Повод вишлиста — повод этого напоминания: тот же день рождения, Новый год
// или та же значимая дата.
const isReminderOccasion = (
  reminder: Pick<Reminder, "dateId" | "kind">,
  occasion: Occasion | undefined,
): boolean =>
  occasion?.kind === reminder.kind &&
  (reminder.kind !== "important" || occasion.dateId === reminder.dateId);

// Над каким вишлистом стоит баннер (spec-multi-wishlists §4.6): над
// вишлистом с этим поводом (из нескольких — самым новым: ряд идёт по
// созданию), иначе над главным. undefined — вишлистов не знаем: баннер как
// раньше, над тем, что открыт.
export const reminderWishlistId = (
  reminder: Pick<Reminder, "dateId" | "kind">,
  lists: ReadonlyArray<Pick<WishlistSummary, "id" | "occasion">>,
  mainId: string | undefined,
): string | undefined =>
  [...lists]
    .reverse()
    .find((list) => isReminderOccasion(reminder, list.occasion))?.id ?? mainId;
