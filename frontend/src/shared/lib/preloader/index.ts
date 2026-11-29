import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";

import { PRELOADER_ID } from "./constants";
import {
  FADE_MS,
  type PreloaderController,
  createPreloaderController,
} from "./controller";

// Прелоадер — статический HTML из корневого layout (#app-preloader, DESIGN.md
// §6): он виден ещё до загрузки JS. Здесь — только решение, когда его убрать.

export { PRELOADER_ID } from "./constants";
// Разрешённая запись мимо мок-сервера (TASKS T21): прелоадер уже показывался.
const SEEN_KEY = "swipeit:preloader:seen";

const readSeen = () => {
  try {
    return window.localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
};

let controller: null | PreloaderController = null;

// Прелоадер исчез — компонент в layout возвращает null. Узел убирает сам
// React, а не мы руками: при клиентском «Назад» корневой layout монтируется
// заново, и вставленный обратно прелоадер закрыл бы экран навсегда.
let done = false;
const doneListeners = new Set<() => void>();
const finish = () => {
  done = true;
  doneListeners.forEach((listener) => listener());
};

export const usePreloaderDone = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      doneListeners.add(listener);
      return () => doneListeners.delete(listener);
    },
    () => done,
    () => false,
  );

const getController = (): null | PreloaderController => {
  if (typeof window === "undefined") return null;
  if (controller) return controller;
  controller = createPreloaderController({
    seenBefore: readSeen(),
    now: () => performance.now(),
    setTimer: (callback, ms) => window.setTimeout(callback, ms),
    clearTimer: (id) => window.clearTimeout(id as number),
    markSeen: () => {
      try {
        window.localStorage.setItem(SEEN_KEY, "1");
      } catch {
        // Хранилище недоступно (приватный режим) — просто покажем
        // хореографию целиком и в следующий раз.
      }
    },
    removeNode: () => {
      // Исчезновение 300ms, потом узла нет.
      document.getElementById(PRELOADER_ID)?.setAttribute("data-hidden", "");
      window.setTimeout(finish, FADE_MS);
      armLater();
    },
  });
  return controller;
};

// Запуск часов прелоадера (предел 4s считается от начала загрузки страницы).
export const startPreloader = () => {
  getController();
};

export const isPreloaderHidden = () => getController()?.isHidden() ?? true;

// Приложение запустилось (или не смогло — ошибку тоже пора показать).
export const settlePreloaderApp = () => getController()?.appSettled();

export const holdPreloader = (key: string) => getController()?.hold(key);

export const releasePreloader = (key: string) => getController()?.release(key);

// Экран держит прелоадер, пока active: лента — до декодированного фото первой
// карточки, гостевой вишлист — до первого запроса. Layout-эффект: удержание
// нового экрана ставится в том же коммите, где старый своё снял.
export const usePreloaderHold = (key: string, active: boolean) => {
  useLayoutEffect(() => {
    if (!active) return;
    holdPreloader(key);
    return () => releasePreloader(key);
  }, [key, active]);
};

// Чанки «на потом» (шторки, тост, демо-панель — T31, T32) первому экрану не
// нужны и в стартовый бандл не входят. Грузим их при простое после первого
// экрана: прелоадер начал уходить, а на ленте ещё и фото первой карточки уже
// пришло (useIdlePreloadHold) — сеть у него не отнимаем. Если человек
// коснулся экрана раньше (касание, клавиша, мышь) — сразу: шторка
// понадобится вот-вот, а от касания до нажатия кнопки обычно проходит больше
// времени, чем грузится её чанк.
const ACTION_EVENTS = ["pointerdown", "pointermove", "keydown"] as const;
// Простой может не наступить (анимации, бот в фоне) — не ждём его дольше.
const IDLE_TIMEOUT_MS = 1500;
// Без requestIdleCallback (Safari) — просто пауза после события load.
const IDLE_FALLBACK_MS = 300;
const later = new Set<() => void>();
const laterHolds = new Set<string>();
let laterArmed = false;
let laterFired = false;

const fireLater = () => {
  if (laterFired) return;
  laterFired = true;
  for (const type of ACTION_EVENTS)
    window.removeEventListener(type, onFirstAction, true);
  const listeners = [...later];
  later.clear();
  listeners.forEach((listener) => listener());
};

function onFirstAction(event: Event) {
  // Мышь над страницей — уже намерение; палец «движется» только касаясь.
  if (
    event.type === "pointermove" &&
    (event as PointerEvent).pointerType !== "mouse"
  )
    return;
  fireLater();
}

const scheduleIdle = () => {
  if (!laterArmed || laterFired || laterHolds.size > 0) return;
  const onLoad = () => {
    if (typeof window.requestIdleCallback === "function")
      window.requestIdleCallback(fireLater, { timeout: IDLE_TIMEOUT_MS });
    else window.setTimeout(fireLater, IDLE_FALLBACK_MS);
  };
  if (document.readyState === "complete") onLoad();
  else window.addEventListener("load", onLoad, { once: true });
};

// Прелоадер начал уходить — первый экран готов.
function armLater() {
  if (laterArmed) return;
  laterArmed = true;
  for (const type of ACTION_EVENTS) {
    window.addEventListener(type, onFirstAction, {
      capture: true,
      passive: true,
    });
  }
  scheduleIdle();
}

// Загрузить чанк «на потом»: при простое после первого экрана или по первому
// действию человека, что раньше.
export const usePreloadWhenIdle = (preload: () => void) => {
  useEffect(() => {
    if (laterFired) {
      preload();
      return;
    }
    later.add(preload);
    return () => {
      later.delete(preload);
    };
  }, [preload]);
};

// Экран просит не грузить чанки «на потом» при простое, пока active: лента —
// до фото первой карточки (на случай, если прелоадер ушёл по пределу 4 с).
// Первое действие человека удержание не ждёт.
export const useIdlePreloadHold = (key: string, active: boolean) => {
  useLayoutEffect(() => {
    if (!active) return;
    laterHolds.add(key);
    return () => {
      laterHolds.delete(key);
      scheduleIdle();
    };
  }, [key, active]);
};
