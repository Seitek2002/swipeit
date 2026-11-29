"use client";

import { useEffect, useState } from "react";

import { COLORS } from "@/shared/config";
import { cn } from "@/shared/lib/utils";

type Props = {
  className?: string;
  label: string;
  value: string;
};

// Библиотека qrcode (~11 КБ gzip) нужна только когда QR на экране — грузим
// её отдельным чанком, а не в стартовом бандле (T31). Чанк подтягивается,
// как только на экране появились кнопки отправки (preloadQrCode в
// ShareActions), поэтому QR рисуется с первого тапа «QR».
const loadQrCode = () => import("qrcode").then((module) => module.default);

export const preloadQrCode = () => {
  void loadQrCode().catch(() => undefined);
};

// QR рисуется на бумаге чернилами: сканерам нужен тёмный узор на светлом фоне,
// а светлый квадрат на бархате и так читается как бумажная вещь.
export const QrCode = ({ value, label, className }: Props) => {
  const [svg, setSvg] = useState("");

  useEffect(() => {
    if (!value) return;
    let cancelled = false;
    void loadQrCode()
      .then((QRCode) =>
        QRCode.toString(value, {
          type: "svg",
          margin: 2,
          // L, а не M: в демо в QR — адрес на 450–550 символов (?d=…), и с M
          // узор выходил слишком мелким для камеры через стол. С экрана код не
          // царапается — запас на повреждения ему не нужен.
          errorCorrectionLevel: "L",
          color: { dark: COLORS.ink, light: COLORS.paper },
        }),
      )
      .then((result) => {
        if (!cancelled) setSvg(result);
      })
      // Чанк не загрузился (связь пропала) — остаётся бумажный квадрат без
      // узора; ссылку можно отправить кнопками рядом.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [value]);

  return (
    <div
      role="img"
      aria-label={label}
      className={cn(
        "bg-paper aspect-square overflow-hidden rounded-field [&>svg]:block [&>svg]:h-full [&>svg]:w-full",
        className,
      )}
      // Разметка приходит из библиотеки qrcode и содержит только <svg> с путями.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
};
