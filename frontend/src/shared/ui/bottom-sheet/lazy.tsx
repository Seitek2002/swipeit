"use client";

import { type ComponentType, useEffect, useState } from "react";

import { toast } from "../toast";

type SheetProps = { open: boolean };

type LazySheet<P extends SheetProps> = ComponentType<P> & {
  // Загрузить чанк заранее — при простое после первого экрана или первом
  // действии человека (usePreloadWhenIdle), чтобы шторка открылась с первого
  // тапа.
  preload: () => void;
};

// Шторка отдельным чанком (T31): её код не нужен до первого действия, а в
// стартовом бандле он задерживает первый кадр. До первого open компонент
// ничего не рисует и чанк не просит; после — рисует настоящую шторку и
// больше не размонтирует её, чтобы отыграла анимация закрытия.
//
// Чанк обычно уже загружен через preload (страница зовёт его при простое
// или первом касании) — тогда шторка открывается в том же кадре, что и без ленивой
// загрузки. Если нет — открывается, как только чанк придёт.
export function lazySheet<P extends SheetProps>(
  load: () => Promise<ComponentType<P>>,
): LazySheet<P> {
  let loaded: ComponentType<P> | null = null;
  let pending: null | Promise<ComponentType<P>> = null;

  const request = (): Promise<ComponentType<P>> => {
    pending ??= load().then(
      (component) => {
        loaded = component;
        return component;
      },
      (error: unknown) => {
        // Связь пропала — следующее открытие попробует ещё раз.
        pending = null;
        throw error;
      },
    );
    return pending;
  };

  const Lazy = (props: P) => {
    // React Compiler выносит инициализатор useState (() => loaded) из
    // замыкания lazySheet на уровень модуля — и loaded там не определён.
    // Компонент простой, мемоизация ему не нужна.
    "use no memo";
    const [seen, setSeen] = useState(false);
    const [failed, setFailed] = useState(false);
    const [Sheet, setSheet] = useState<ComponentType<P> | null>(() => loaded);
    // Производное состояние: однажды открытая шторка остаётся смонтированной.
    // После неудачной загрузки ждём, пока экран закроет шторку, — иначе
    // без связи загрузка повторялась бы по кругу.
    if (props.open && !seen && !failed) setSeen(true);
    if (!props.open && failed) setFailed(false);

    // Чанк догрузился уже после монтирования (preload) — берём его сразу, без
    // лишнего кадра.
    const Current = Sheet ?? loaded;

    useEffect(() => {
      if (!seen || Current) return;
      let cancelled = false;
      request().then(
        (component) => {
          if (!cancelled) setSheet(() => component);
        },
        () => {
          if (cancelled) return;
          // Не загрузилось: шторки нет, говорим об этом. Следующее открытие
          // попробует ещё раз.
          setSeen(false);
          setFailed(true);
          toast("Не получилось открыть. Проверь связь", { tone: "error" });
        },
      );
      return () => {
        cancelled = true;
      };
    }, [seen, Current]);

    if (!seen || !Current) return null;
    return <Current {...props} />;
  };

  return Object.assign(Lazy, {
    preload: () => {
      void request().catch(() => undefined);
    },
  });
}

// Сама шторка (и полный motion с перетаскиванием) отдельным чанком — для
// экранов, где шторка — редкое действие поверх первого кадра (демо-панель).
export const LazyBottomSheet = lazySheet(() =>
  import("./ui").then((module) => module.BottomSheet),
);
