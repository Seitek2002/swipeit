"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

import { Copy, QrCode as QrIcon, Share2 } from "lucide-react";

import { trackStep } from "@/shared/api";
import {
  type SharePayload,
  canNativeShare,
  copyText,
  shareNative,
} from "@/shared/lib/dom";
import { useMounted } from "@/shared/lib/dom";
import { cn } from "@/shared/lib/utils";

import { QrCode, preloadQrCode } from "../qr-code";
import { toast } from "../toast";

type Props = {
  // «Скопировать» кладёт текст вместе со ссылкой — для сообщения в чат
  // («Жеребьёвка прошла: …», Q06), а не только ссылку. Ссылка — с новой
  // строки (G02): голый адрес на 500 символов в чате никто не читает, а
  // на компьютере «Поделиться» нет — остаётся только «Скопировать».
  copyWithText?: boolean;
  // Ссылка собирается по требованию: перед отправкой сохраняется повод,
  // сообщение и т. п.
  getPayload: () => Promise<SharePayload>;
  // Что отправляем. Для вишлиста нажатие кнопки — шаг воронки remote
  // (share_channel_*, auto-tasks-pm-3 R09: находят ли WhatsApp за
  // «Поделиться»). Остальные отправки воронка не считает.
  kind?: "wishlist";
  // Ошибку, которую экран разбирает сам (NAME_REQUIRED → спросить имя),
  // он забирает себе: вернул true — тоста нет, retry повторяет нажатие.
  onError?: (error: unknown, retry: () => void) => boolean;
  qrLabel: string;
  // На экране уже есть своя главная кнопка (лобби: «Поехали» / «Готов») —
  // тогда и первая кнопка отправки вторичная: мандарин один (DESIGN.md §1).
  secondary?: boolean;
};

type Channel = "copy" | "qr" | "system";

const CHANNEL_STEP = {
  system: "share_channel_system",
  copy: "share_channel_copy",
  qr: "share_channel_qr",
} as const;

const ICON = { size: 22, strokeWidth: 1.75, "aria-hidden": true } as const;

// Кнопки отправки — ряд круглых иконок 56px с подписями (DESIGN.md §8.4,
// эталон — quick-start.html, кадр 4; решение владельца от 27.11.2026:
// Telegram и WhatsApp убраны — они есть в «Поделиться»). Первая — мандарин,
// если на экране нет своей главной кнопки. Подпись короткая, полное
// название — в aria-label: он начинается с видимой подписи (axe
// label-content-name-mismatch).
const CIRCLE =
  "grid size-14 place-items-center rounded-full transition-transform duration-[120ms] group-active:scale-[0.94]";
const PRIMARY =
  "bg-mandarin text-ink shadow-[0_10px_24px_-10px_rgb(255_138_61/0.6)]";
const SECONDARY = "bg-velvet-3 text-paper";

type ButtonProps = {
  busy: boolean;
  caption: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  pressed?: boolean;
  primary: boolean;
};

const ShareButton = ({
  busy,
  caption,
  icon,
  label,
  onClick,
  pressed,
  primary,
}: ButtonProps) => (
  <button
    type="button"
    aria-label={label}
    aria-pressed={pressed}
    aria-disabled={busy || undefined}
    onClick={onClick}
    className="group text-rose flex min-w-[72px] flex-col items-center gap-1.5 select-none aria-disabled:pointer-events-none aria-disabled:opacity-40"
  >
    <span className={cn(CIRCLE, primary ? PRIMARY : SECONDARY)}>{icon}</span>
    <span aria-hidden className="text-caption whitespace-nowrap">
      {caption}
    </span>
  </button>
);

// Код появился — прокрутить к нему; без анимации, если её просили убрать.
const revealQr = (node: HTMLDivElement | null) => {
  if (!node) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  node.scrollIntoView({
    block: "nearest",
    behavior: reduce ? "auto" : "smooth",
  });
};

export const ShareActions = ({
  getPayload,
  kind,
  onError,
  qrLabel,
  secondary = false,
  copyWithText = false,
}: Props) => {
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  // Не disabled: выключенная кнопка теряет фокус, он падает на <body>, и
  // Escape больше не закрывает шторку. Повторное нажатие отсекаем здесь.
  const busyRef = useRef(false);
  const [qrUrl, setQrUrl] = useState<null | string>(null);
  const native = mounted && canNativeShare();
  // Кнопки отправки на экране — чанк qrcode подтягиваем сразу: к нажатию «QR»
  // он уже загружен (T31).
  useEffect(preloadQrCode, []);

  // fail — убрать то, что нажатие успело открыть; again — как повторить
  // нажатие, когда экран разобрал ошибку сам (onError).
  //
  // channel — какой кнопкой отправили: шаг воронки по нажатию, а не по
  // успеху (человек мог закрыть системное окно — кнопку он всё равно нашёл).
  const run = async (
    action: (payload: SharePayload) => Promise<void> | void,
    {
      channel,
      fail,
      again,
    }: { again?: () => void; channel?: Channel; fail?: () => void } = {},
  ) => {
    if (busyRef.current) return;
    if (channel && kind === "wishlist") trackStep(CHANNEL_STEP[channel]);
    busyRef.current = true;
    setBusy(true);
    try {
      await action(await getPayload());
    } catch (error) {
      fail?.();
      const retry = again ?? (() => void run(action, { channel }));
      if (onError?.(error, retry)) return;
      toast("Не получилось собрать ссылку", {
        tone: "error",
        action: { label: "Повторить", onClick: retry },
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const copy = () =>
    void run(
      async (payload) => {
        const ok = await copyText(
          copyWithText && payload.text
            ? `${payload.text}\n${payload.url}`
            : payload.url,
        );
        const done = copyWithText
          ? "Текст со ссылкой скопирован"
          : "Ссылка скопирована";
        toast(ok ? done : "Не получилось скопировать", {
          tone: ok ? "success" : "error",
        });
      },
      { channel: "copy" },
    );

  // Главная — первая кнопка ряда, если на экране нет своей главной.
  const primaryFirst = !secondary;

  return (
    <div className="flex flex-col gap-2">
      <div className="mt-5 mb-2 flex justify-center gap-4">
        {native && (
          <ShareButton
            label="Поделиться"
            caption="Поделиться"
            icon={<Share2 {...ICON} />}
            primary={primaryFirst}
            busy={busy}
            onClick={() =>
              void run(
                (payload) => shareNative(payload).then(() => undefined),
                { channel: "system" },
              )
            }
          />
        )}
        <ShareButton
          label="Скопировать ссылку"
          caption="Скопировать"
          icon={<Copy {...ICON} />}
          primary={!native && primaryFirst}
          busy={busy}
          onClick={copy}
        />
        <ShareButton
          label={qrUrl ? "Скрыть QR-код" : "Показать QR-код"}
          caption="QR-код"
          icon={<QrIcon {...ICON} />}
          primary={false}
          pressed={Boolean(qrUrl)}
          busy={busy}
          onClick={() =>
            qrUrl
              ? setQrUrl(null)
              : void run((payload) => setQrUrl(payload.url), {
                  channel: "qr",
                })
          }
        />
      </div>
      {qrUrl && (
        // Кнопки — внизу шторки, и код появлялся за краем экрана: выглядело
        // как «не нажалось» (auto-tasks U06). Показываем его целиком.
        <div ref={revealQr}>
          <QrCode
            value={qrUrl}
            label={qrLabel}
            // Во всю ширину шторки (до 320 px), а не 224 px: модули длинной
            // ссылки крупнее и считываются с другого телефона. На низком
            // экране — не выше 45 % высоты: шторке нужно место и для формы.
            className="mx-auto mt-2 size-[min(20rem,45dvh)] max-w-full"
          />
        </div>
      )}
    </div>
  );
};
