"use client";

import { ChevronLeft, ChevronRight, Share, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export type Slide =
  | { kind: "title" | "stat"; heading: string; big: string; caption: string }
  | { kind: "list"; heading: string; items: { label: string; detail: string }[] }
  | { kind: "photos"; heading: string; photos: string[] };

type ShareData = { group: string; year: number; numbers: { value: string; label: string }[]; awards: string[] };

/** Draws the summary card that gets shared: numbers and awards only, never a photo. */
async function summaryImage(data: ShareData): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const c = canvas.getContext("2d");
  if (!c) return null;
  const font = (weight: number, size: number) => `${weight} ${size}px -apple-system, "Segoe UI", Roboto, sans-serif`;

  c.fillStyle = "#c8421c";
  c.fillRect(0, 0, 1080, 1350);
  c.fillStyle = "#fff";
  c.font = font(600, 44);
  c.fillText(data.group, 80, 150, 920);
  c.font = font(800, 220);
  c.fillText(String(data.year), 72, 370);

  data.numbers.forEach((n, i) => {
    const x = 80 + (i % 2) * 480;
    const y = 560 + Math.floor(i / 2) * 230;
    c.font = font(800, 120);
    c.fillText(n.value, x, y, 440);
    c.font = font(500, 40);
    c.fillText(n.label, x, y + 60, 440);
  });

  c.font = font(500, 36);
  data.awards.slice(0, 4).forEach((award, i) => c.fillText(award, 80, 1060 + i * 56, 920));
  c.globalAlpha = 0.8;
  c.font = font(600, 34);
  c.fillText("Next Up", 80, 1290);

  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

/**
 * The recap as a deck of full-screen slides: tap the right or left side, swipe, or use the
 * arrow keys. Works without motion; nothing advances by itself.
 */
export function RecapDeck({ slides, backHref, share }: { slides: Slide[]; backHref: string; share: ShareData }) {
  const [index, setIndex] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const touchStart = useRef<number | null>(null);
  const last = slides.length - 1;

  const go = useCallback((step: number) => setIndex((i) => Math.min(last, Math.max(0, i + step))), [last]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") go(1);
      if (event.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  async function shareCard() {
    setNote(null);
    const blob = await summaryImage(share);
    if (!blob) return setNote("Couldn't create the image.");
    const file = new File([blob], `next-up-${share.year}.png`, { type: "image/png" });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `${share.group} ${share.year}` });
        return;
      }
    } catch {
      return; // the share sheet was closed
    }
    // No share sheet for files here: save the image instead.
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(url);
    setNote("Saved as an image.");
  }

  const slide = slides[index];

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-primary text-primary-foreground"
      onTouchStart={(e) => (touchStart.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchStart.current === null) return;
        const moved = e.changedTouches[0].clientX - touchStart.current;
        touchStart.current = null;
        if (Math.abs(moved) > 50) go(moved < 0 ? 1 : -1);
      }}
    >
      <div className="flex items-center gap-3 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
        <ol className="flex flex-1 gap-1" aria-label={`Slide ${index + 1} of ${slides.length}`}>
          {slides.map((_, i) => (
            <li key={i} className={`h-1 flex-1 rounded-full ${i <= index ? "bg-primary-foreground" : "bg-primary-foreground/30"}`} />
          ))}
        </ol>
        <Link href={backHref} aria-label="Close recap" className="flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-primary-foreground/60">
          <X className="size-6" aria-hidden />
        </Link>
      </div>

      <section key={index} aria-live="polite" className="flex flex-1 flex-col justify-center px-8 motion-safe:animate-in motion-safe:fade-in">
        <p className="text-lg font-medium opacity-85">{slide.heading}</p>
        {(slide.kind === "title" || slide.kind === "stat") && (
          <>
            <p className="mt-2 text-[clamp(3.5rem,22vw,8rem)] leading-none font-extrabold tracking-tight break-words">{slide.big}</p>
            <p className="mt-4 text-xl opacity-90">{slide.caption}</p>
          </>
        )}
        {slide.kind === "list" && (
          <ul className="mt-6 space-y-5">
            {slide.items.map((item) => (
              <li key={item.label}>
                <p className="text-3xl leading-tight font-bold tracking-tight">{item.label}</p>
                <p className="mt-1 text-lg opacity-85">{item.detail}</p>
              </li>
            ))}
          </ul>
        )}
        {slide.kind === "photos" && (
          <ul className="mt-6 grid grid-cols-2 gap-2">
            {slide.photos.map((url) => (
              <li key={url} className="aspect-square overflow-hidden rounded-2xl bg-primary-foreground/10">
                {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived link */}
                <img src={url} alt="" className="size-full object-cover" />
              </li>
            ))}
          </ul>
        )}

        {index === last && (
          <div className="mt-10 space-y-2">
            <Button variant="secondary" size="lg" className="h-12 w-full text-base" onClick={shareCard}>
              <Share aria-hidden />
              Share the summary
            </Button>
            <p className="text-center text-sm opacity-80">A card with the numbers and awards. No photos.</p>
            {note && (
              <p role="status" className="text-center text-sm">
                {note}
              </p>
            )}
          </div>
        )}
      </section>

      <div className="flex items-center justify-between px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        <button type="button" onClick={() => go(-1)} disabled={index === 0} aria-label="Previous slide" className="flex size-12 items-center justify-center rounded-full bg-primary-foreground/15 outline-none focus-visible:ring-3 focus-visible:ring-primary-foreground/60 disabled:opacity-30">
          <ChevronLeft className="size-6" aria-hidden />
        </button>
        <button type="button" onClick={() => go(1)} disabled={index === last} aria-label="Next slide" className="flex size-12 items-center justify-center rounded-full bg-primary-foreground/15 outline-none focus-visible:ring-3 focus-visible:ring-primary-foreground/60 disabled:opacity-30">
          <ChevronRight className="size-6" aria-hidden />
        </button>
      </div>
    </div>
  );
}
