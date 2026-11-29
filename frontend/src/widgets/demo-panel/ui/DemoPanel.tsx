"use client";

import { useId, useState, useSyncExternalStore } from "react";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";

import { useMyDates } from "@/features/important-dates";

import { type User, useLoginDemo, useMe, usePresence } from "@/entities/user";

import {
  type DemoSettings,
  demoKeys,
  getDemoSettings,
  getDemoUsers,
  getMode,
  isApiError,
  isBotLeader,
  jumpToReminder,
  resetDemoHints,
  subscribeBotLeader,
  updateDemoSettings,
  userKeys,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { clock, useClockOffset } from "@/shared/lib/clock";
import { formatDayMonth, pluralize, toDateKey } from "@/shared/lib/format";
import { usePreloadWhenIdle } from "@/shared/lib/preloader";
import { cn } from "@/shared/lib/utils";
import { useDemoSettingsStore, useSessionStore } from "@/shared/store";
import {
  Avatar,
  Button,
  Chip,
  LazyBottomSheet,
  Switch,
  toast,
} from "@/shared/ui";

import { useBotLog, useBotLogFeed } from "../model";

const DAY = 24 * 60 * 60 * 1000;

// Шторка панели и кнопки внутри неё (с диалогами подтверждения на полном
// motion) — отдельными чанками (T31): язычок «Демо» виден сразу после
// прелоадера, а шторку открывают редко. Чанки берём при простое или первом
// касании (T32).
const loadReset = () =>
  import("@/features/demo-reset").then((module) => module.ResetDemoButton);
const loadNewYear = () =>
  import("@/features/demo-scenario").then((module) => module.LoadNewYearButton);
const ResetDemoButton = dynamic(loadReset, { ssr: false });
const LoadNewYearButton = dynamic(loadNewYear, { ssr: false });
const preloadPanel = () => {
  LazyBottomSheet.preload();
  void loadReset().catch(() => undefined);
  void loadNewYear().catch(() => undefined);
};

const SPEEDS: Array<{ label: string; value: DemoSettings["botSpeed"] }> = [
  { value: "slow", label: "Медленно" },
  { value: "normal", label: "Нормально" },
  { value: "fast", label: "Быстро" },
  { value: "off", label: "Выкл" },
];

const timeLabel = (at: number) =>
  new Date(at).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });

// «Смотреть как» (DESIGN.md §8.10): сменить пользователя только в этой
// вкладке — вторая вкладка остаётся собой (сессия вкладки, TECH_SPEC §7).
const WatchAs = ({ onPicked }: { onPicked: () => void }) => {
  const activeUserId = useSessionStore((state) => state.activeUserId);
  const setActiveUser = useSessionStore((state) => state.setActiveUser);
  const users = useQuery({
    queryKey: demoKeys.users(),
    queryFn: getDemoUsers,
  });

  const pick = (user: User) => {
    if (user.id === activeUserId) return;
    // «Последнего пользователя» не трогаем: новые вкладки открываются собой.
    setActiveUser(user.id, { remember: false });
    toast(
      user.name?.trim()
        ? `Смотришь как ${user.name}`
        : "Смотришь как профиль без имени",
    );
    onPicked();
  };

  return (
    <section>
      <p className="text-label mb-3">Смотреть как</p>
      <ul className="no-scrollbar -mx-5 flex gap-3 overflow-x-auto px-5 pt-1 pb-1">
        {(users.data ?? []).map((user) => {
          const active = user.id === activeUserId;
          const name = user.name?.trim();
          return (
            <li key={user.id} className="flex-none">
              <button
                type="button"
                aria-pressed={active}
                onClick={() => pick(user)}
                // Имя обрезается по ширине аватара, а «Без имени» шире 64px —
                // для него кнопка раздвигается, чтобы подпись читалась целиком.
                className={cn(
                  "flex flex-col items-center gap-1.5",
                  name ? "w-16" : "min-w-16",
                )}
              >
                <span
                  className={cn(
                    "rounded-full p-[3px]",
                    active && "shadow-[0_0_0_2px_var(--color-paper)]",
                  )}
                >
                  <Avatar
                    name={user.name}
                    color={user.avatarColor}
                    size={48}
                    decorative
                  />
                </span>
                <span
                  className={cn(
                    "text-caption text-center",
                    name ? "w-full truncate" : "whitespace-nowrap",
                    active ? "text-paper" : "text-rose",
                  )}
                >
                  {name || "Без имени"}
                </span>
                {/* Чей это экран сейчас: при двух «Айгерим» (своя и демо)
                    иначе не отличить (auto-tasks U16). */}
                {active && (
                  <span className="text-caption text-champagne -mt-1.5">
                    ты
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

// Демо-панель (DESIGN.md §8.10): режим, «Смотреть как», скорость ботов,
// задержки и ошибки API, перемотка времени, сброс и лента действий ботов.
// Кнопка видна, только когда в профиле включён «Режим демонстрации».
export const DemoPanel = () => {
  useBotLogFeed();
  const queryClient = useQueryClient();
  const demoMode = useDemoSettingsStore((state) => state.demoMode);
  const storedSettings = useDemoSettingsStore((state) => state.settings);
  const isLan = getMode() === "lan";
  // Настройки — через API: в lan они общие и живут на ноутбуке.
  const settingsQuery = useQuery({
    queryKey: demoKeys.settings(),
    queryFn: getDemoSettings,
    placeholderData: storedSettings,
  });
  const settings = settingsQuery.data ?? storedSettings;
  const presence = usePresence();
  const clockOffset = useClockOffset();
  const activeUserId = useSessionStore((state) => state.activeUserId);
  const entries = useBotLog((state) => state.entries);
  const leader = useSyncExternalStore(
    subscribeBotLeader,
    isBotLeader,
    () => false,
  );
  const [open, setOpen] = useState(false);
  usePreloadWhenIdle(preloadPanel);
  const router = useRouter();
  const loginDemo = useLoginDemo();
  const [hintsPending, setHintsPending] = useState(false);
  const [jumpPending, setJumpPending] = useState(false);
  const jumpHintId = useId();
  const me = useMe();
  const myDates = useMyDates();
  // День рождения — тоже своя дата (DESIGN.md §8.10). Пока профиль или даты
  // не загрузились, кнопку не гасим: сервер сам ответит, если дат нет.
  const noOwnDates =
    me.data !== undefined &&
    myDates.data !== undefined &&
    !me.data.birthday &&
    myDates.data.length === 0;

  // «Перемотать к напоминанию» (DESIGN.md §8.10): часы встают за 30 дней до
  // ближайшей своей даты, чьё напоминание ещё не скрыто. Перечитываем
  // настройки (часы) и users (напоминание) — баннер и точка на табе
  // появляются сами; ведём на вишлист, где виден баннер.
  const jumpToNextReminder = () => {
    setJumpPending(true);
    jumpToReminder()
      .then(
        () => {
          void queryClient.invalidateQueries({ queryKey: demoKeys.all });
          void queryClient.invalidateQueries({ queryKey: userKeys.all });
          setOpen(false);
          router.push(ROUTES.WISHLIST);
        },
        (error: unknown) =>
          toast(
            isApiError(error) && error.code === "VALIDATION"
              ? error.message
              : "Не получилось. Попробуй ещё раз",
            { tone: "error" },
          ),
      )
      .finally(() => setJumpPending(false));
  };

  // «Показать обучение снова» (DESIGN.md §8.10): снимает deck_guide и
  // taste_toast — обучающая карточка снова первая.
  const showGuideAgain = () => {
    setHintsPending(true);
    resetDemoHints()
      .then(
        (user) => {
          queryClient.setQueryData(userKeys.me(), user);
          setOpen(false);
          router.push(ROUTES.GIFTS);
        },
        () =>
          toast("Не получилось. Попробуй ещё раз", {
            tone: "error",
          }),
      )
      .finally(() => setHintsPending(false));
  };

  if (!demoMode || !activeUserId) return null;

  const patch = (next: Partial<DemoSettings>) =>
    updateDemoSettings(next)
      .then(() => {
        // Часы сдвинулись — у напоминания другой «Через N дней», а то и
        // вовсе другое: перечитываем и его (ключ под users).
        if (next.clockOffsetMs !== undefined)
          void queryClient.invalidateQueries({
            queryKey: userKeys.reminders(),
          });
        return queryClient.invalidateQueries({ queryKey: demoKeys.all });
      })
      .catch(() => toast("Не получилось сохранить", { tone: "error" }));

  const today = formatDayMonth(toDateKey(clock.at(clockOffset)));

  return (
    <>
      {/* Язычок у правого края на 45% высоты, а не круг над таб-баром: внизу
          живут кнопки колоды и главные кнопки экранов, сверху — действия шапки.
          Видимая часть 18 px помещается в боковое поле экрана (20 px). Зона
          нажатия 24×56 — осознанное исключение из 44 px: кнопка только для
          ведущего демо, а широкая зона перехватывала «⋮» у желаний, «Голос»
          и поле даты у правого края (QA T20). */}
      <button
        type="button"
        aria-label="Демо-панель"
        onClick={() => setOpen(true)}
        className="bg-velvet-3 text-champagne border-line shadow-lift absolute top-[45%] right-0 z-[60] grid h-14 w-[18px] -translate-y-1/2 place-items-center rounded-l-[14px] border border-r-0 before:absolute before:inset-y-0 before:right-0 before:-left-[6px] before:content-['']"
      >
        <Sparkles aria-hidden size={14} strokeWidth={1.75} />
      </button>
      <LazyBottomSheet
        open={open}
        onClose={() => setOpen(false)}
        title="Демо-панель"
        height="full"
      >
        <div className="flex flex-col gap-6 pb-4">
          <p className="text-caption text-rose flex items-center gap-2">
            <span aria-hidden className="bg-mint size-2 rounded-full" />
            {isLan
              ? `Локальная сеть: ${pluralize(presence.data?.devices ?? 0, ["устройство", "устройства", "устройств"])} онлайн`
              : `На этом устройстве: ${leader ? "боты работают в этой вкладке" : "боты — в другой вкладке"}`}
          </p>

          <WatchAs onPicked={() => setOpen(false)} />

          <section className="flex flex-col gap-3">
            <p className="text-label">Скорость ботов</p>
            {/* Чипы, а не сегменты: четыре подписи в узкой шторке не
                помещаются в одну дорожку. */}
            <div
              role="group"
              aria-label="Скорость ботов"
              className="flex flex-wrap gap-2"
            >
              {SPEEDS.map((speed) => (
                <Chip
                  key={speed.value}
                  selected={settings.botSpeed === speed.value}
                  onClick={() => void patch({ botSpeed: speed.value })}
                >
                  {speed.label}
                </Chip>
              ))}
            </div>
          </section>

          <section className="flex flex-col gap-1">
            <Switch
              label="Без задержек API"
              description="Ответы сразу, без 150–450 мс"
              checked={settings.noDelays}
              onChange={(noDelays) => void patch({ noDelays })}
            />
            <Switch
              label="Случайные ошибки"
              description="Каждый десятый запрос — ошибка связи"
              checked={settings.randomErrors}
              onChange={(randomErrors) => void patch({ randomErrors })}
            />
          </section>

          <section className="flex flex-col gap-3">
            <p className="text-label">
              Время в демо: <span className="text-paper">{today}</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() =>
                  void patch({ clockOffsetMs: settings.clockOffsetMs + DAY })
                }
              >
                Перемотать на 1 день
              </Button>
              {settings.clockOffsetMs !== 0 && (
                <Button
                  variant="ghost"
                  onClick={() => void patch({ clockOffsetMs: 0 })}
                >
                  Вернуть часы
                </Button>
              )}
            </div>
            <div className="flex flex-col items-start gap-1.5">
              <Button
                variant="secondary"
                loading={jumpPending}
                disabled={noOwnDates}
                aria-describedby={noOwnDates ? jumpHintId : undefined}
                onClick={jumpToNextReminder}
              >
                Перемотать к напоминанию
              </Button>
              {noOwnDates && (
                <p id={jumpHintId} className="text-caption text-rose">
                  Сначала отправь вишлист с датой
                </p>
              )}
            </div>
          </section>

          <section>
            <p className="text-label mb-2">Лента событий</p>
            {entries.length === 0 ? (
              <p className="text-caption text-rose">
                Здесь появится, что сделали боты: например, «Азамат забронировал
                подарок».
              </p>
            ) : (
              <ul className="flex flex-col" aria-live="polite">
                {entries.map((entry) => (
                  <li
                    key={entry.id}
                    className="border-line flex gap-3 border-b py-2 last:border-b-0"
                  >
                    <span className="text-caption text-rose w-11 flex-none tabular-nums">
                      {timeLabel(entry.at)}
                    </span>
                    <span className="text-body text-paper">{entry.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="flex flex-col gap-2">
            <Button
              variant="secondary"
              loading={hintsPending}
              onClick={showGuideAgain}
            >
              Показать обучение снова
            </Button>
            <Button
              variant="secondary"
              loading={loginDemo.isPending}
              onClick={() =>
                loginDemo.mutate(undefined, {
                  onSuccess: () => {
                    setOpen(false);
                    router.push(ROUTES.WISHLIST);
                  },
                  onError: () =>
                    toast("Не получилось войти. Попробуй ещё раз", {
                      tone: "error",
                    }),
                })
              }
            >
              Войти как демо-пользователь
            </Button>
          </div>
          <LoadNewYearButton network={isLan} onDone={() => setOpen(false)} />
          <ResetDemoButton label="Сбросить всё" network={isLan} />
        </div>
      </LazyBottomSheet>
    </>
  );
};
