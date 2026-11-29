import {
  type Occasion,
  WISHLIST_ERRORS,
  WishlistNameSchema,
  isApiError,
  sameWishlistName,
} from "@/shared/api";

// Форма названия вишлиста: шторка «Новый вишлист» и «Переименовать» в
// настройках (spec-multi-wishlists §4.1). Чистые правила — для тестов.

type NamedList = { id: string; name: string };

// Ошибка под полем до запроса: пусто, длиннее 40, повтор без учёта регистра
// (те же правила, что у сервера: WishlistNameSchema и findNameClash).
// exceptId — переименование: своё старое название можно.
export const listNameError = (
  name: string,
  lists: readonly NamedList[],
  exceptId?: string,
): string | undefined => {
  const parsed = WishlistNameSchema.safeParse(name);
  if (!parsed.success) return parsed.error.issues[0]?.message;
  const clash = lists.some(
    (list) => list.id !== exceptId && sameWishlistName(list.name, parsed.data),
  );
  return clash ? WISHLIST_ERRORS.nameTaken : undefined;
};

// Ответ сервера на создание или переименование: повтор и лимит —
// под поле (введённое не теряется), остальное — тостом.
export const listErrorOf = (
  error: unknown,
  fallback: string,
): { field?: string; toast?: string } => {
  if (isApiError(error) && error.code === "VALIDATION") {
    return { field: error.message };
  }
  return { toast: isApiError(error) ? error.message : fallback };
};

// Чипы-подсказки в шторке «Новый вишлист»: тап подставляет название. У
// «Новый год» и «8 Марта» заодно повод; у «День рождения» — если день
// рождения в профиле известен (без даты повод не посчитать). Остальные — без
// повода: он задаётся при отправке (DESIGN.md §8.4, шаг 2).
export type ListHint = {
  kind?: "birthday" | "march_8" | "new_year";
  name: string;
};

export const LIST_HINTS: readonly ListHint[] = [
  { name: "День рождения", kind: "birthday" },
  { name: "Новый год", kind: "new_year" },
  { name: "8 Марта", kind: "march_8" },
  { name: "Новоселье" },
  { name: "Свадьба" },
  { name: "Для дома" },
];

// Подсказки, которых ещё нет среди вишлистов: повтор всё равно не создать.
export const hintsFor = (lists: readonly NamedList[]): ListHint[] =>
  LIST_HINTS.filter(
    (hint) => !lists.some((list) => sameWishlistName(list.name, hint.name)),
  );

// Повод нового вишлиста — по названию: подсказка выбрана (или то же
// название набрано руками). Название поменяли — повода нет.
export const occasionForName = (
  name: string,
  { birthdayKnown }: { birthdayKnown: boolean },
): Occasion | undefined => {
  const hint = LIST_HINTS.find((entry) => sameWishlistName(entry.name, name));
  if (!hint?.kind) return undefined;
  if (hint.kind === "birthday" && !birthdayKnown) return undefined;
  return { kind: hint.kind };
};

// Тост «Вишлист готов» (ux-8 WM06): стал главным — так и говорим, иначе
// «Хочу» молча уходят в новый, пустой вишлист.
export const createdToast = (name: string, madeMain: boolean) =>
  madeMain
    ? `Вишлист «${name}» готов — «Хочу» теперь попадают сюда`
    : `Вишлист «${name}» готов`;
