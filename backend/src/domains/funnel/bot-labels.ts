// Слова бота для отчётов владельца (auto-tasks-metrics-3 M24, M27): одни и те
// же в «Сейчас» и в отчёте пилота — по-русски, без кодов.

// Виды сообщений бота (notifications.kind).
export const BOT_KIND_LABELS: Readonly<Record<string, string>> = {
  santa_drawn: "Санта: жеребьёвка прошла",
  santa_new_letter: "Санта: новое письмо",
  santa_draw_failed: "Санта: жеребьёвка по дате не прошла",
  santa_draw_tomorrow: "Санта: завтра жеребьёвка",
  santa_exchange_soon: "Санта: скоро обмен",
  plan_results: "План: итоги готовы",
};

export const botKindLabel = (kind: string) => BOT_KIND_LABELS[kind] ?? "другое";

// Почему сообщение не ушло (notifications.error).
export const BOT_REASONS: Readonly<Record<string, string>> = {
  blocked: "заблокировали бота",
  no_chat: "не открывали бота",
  // Вышли из Telegram, пока сообщение ждало (sender.ts).
  no_identity: "вышли из Telegram",
  disabled: "выключили уведомления",
  network: "нет связи с Telegram",
  sender: "сбой отправки",
  unknown: "без причины",
};

export const botReason = (reason: string) =>
  BOT_REASONS[reason] ??
  (reason.startsWith("http_") ? "ошибка Telegram" : "другое");
