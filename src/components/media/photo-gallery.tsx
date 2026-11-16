"use client";

import { Download, Ellipsis, Share } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import Lightbox from "yet-another-react-lightbox";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import "yet-another-react-lightbox/styles.css";
import { controlClass } from "@/components/field";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";
import type { PhotoView } from "@/server/data/media";

type Props = {
  photos: PhotoView[];
  /** Activities a photo can be attached to. */
  events: { id: string; label: string }[];
};

/** Shown for a hidden photo until its short-lived link has arrived. */
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/**
 * A hidden photo's thumbnail. Its link lasts 60 seconds, so it is only requested when the
 * tile is about to be seen; once loaded the picture stays on screen.
 */
function HiddenThumb({ assetId }: { assetId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const holder = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const element = holder.current;
    if (!element || src) return;
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      const response = await fetch(`/api/v1/vault/media/${assetId}/url?size=thumb`);
      if (response.ok) setSrc((await response.json()).url);
    }, { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [assetId, src]);

  return (
    <span ref={holder} className="block size-full">
      {src && (
        // eslint-disable-next-line @next/next/no-img-element -- 60-second link to a hidden photo
        <img src={src} alt="" className="size-full object-cover" />
      )}
    </span>
  );
}

type Sheet = "menu" | "caption" | "attach" | "report" | "delete";

const sheetButton =
  "flex min-h-12 w-full items-center rounded-[14px] px-4 text-left text-[16px] font-medium hover:bg-muted active:bg-muted";

/**
 * A grid of photos that opens into a full-screen viewer with swipe, pinch and double-tap zoom.
 * Works for the normal gallery and, once unlocked, for the hidden one: hidden photos get a
 * fresh 60-second link each time one is opened.
 */
export function PhotoGallery({ photos, events }: Props) {
  const router = useRouter();
  const [index, setIndex] = useState<number | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [text, setText] = useState("");
  const [eventId, setEventId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shareFile = useRef<{ id: string; file: File } | null>(null);
  // Fresh links for hidden photos, fetched as they are viewed.
  const [fresh, setFresh] = useState<Record<string, string>>({});

  const current = index === null ? null : photos[index];

  const refreshHidden = useCallback(async (photo: PhotoView) => {
    if (!photo.hidden) return;
    const response = await fetch(`/api/v1/vault/media/${photo.id}/url?size=display`);
    if (response.ok) {
      const { url } = await response.json();
      setFresh((known) => ({ ...known, [photo.id]: url }));
    } else if (response.status === 423) {
      // The gallery locked itself in the meantime.
      setIndex(null);
      router.refresh();
    }
  }, [router]);

  function closeSheet() {
    setSheet(null);
    setError(null);
  }

  async function finish(ok: boolean, code?: string, closeViewer = false) {
    setPending(false);
    if (!ok) {
      setError(messageFor(code));
      return;
    }
    closeSheet();
    if (closeViewer) setIndex(null);
    router.refresh();
  }

  async function download() {
    if (!current) return;
    if (!current.hidden) {
      // An API route that answers with a file download, not a page of the app.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/api/v1/media/${current.id}/download`);
      return;
    }
    const response = await fetch(`/api/v1/vault/media/${current.id}/url?size=original`);
    if (response.ok) {
      window.location.assign((await response.json()).url);
    } else {
      // Most likely the gallery locked itself meanwhile.
      setIndex(null);
      router.refresh();
    }
  }

  /**
   * Hands the photo to the phone's share sheet (from there: Messages, AirDrop, "Add to Shared
   * Album", …). Only for normal photos: nothing hidden is ever offered for sharing.
   *
   * Phones only open the share sheet shortly after a tap. Fetching a large photo can take
   * longer than that, so the fetched file is kept: if the phone refuses, the person is asked
   * to tap Share once more, and that second tap shares at once.
   */
  async function sharePhoto() {
    if (!current || current.hidden) return;
    setError(null);
    try {
      let ready = shareFile.current?.id === current.id ? shareFile.current.file : null;
      if (!ready) {
        const response = await fetch(`/api/v1/media/${current.id}/download`);
        if (!response.ok) throw new Error("download failed");
        const blob = await response.blob();
        ready = new File([blob], "next-up-photo.jpg", { type: blob.type || "image/jpeg" });
        shareFile.current = { id: current.id, file: ready };
      }
      if (navigator.canShare?.({ files: [ready] })) {
        await navigator.share({ files: [ready] });
      } else {
        await download(); // no share sheet for files here: saving is the next best thing
      }
    } catch (problem) {
      const name = problem instanceof Error ? problem.name : "";
      if (name === "AbortError") return; // the share sheet was closed
      setError(name === "NotAllowedError" ? "The photo is ready. Tap Share once more." : "Couldn't share the photo.");
    }
  }

  async function setHidden(hidden: boolean) {
    if (!current) return;
    setPending(true);
    const response = await fetch(`/api/v1/media/${current.id}/visibility`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hidden }),
    });
    const payload = response.ok ? {} : await response.json().catch(() => ({}));
    await finish(response.ok, payload.error, true);
  }

  async function remove() {
    if (!current) return;
    setPending(true);
    const response = await fetch(`/api/v1/media/${current.id}`, { method: "DELETE" });
    const payload = response.ok ? {} : await response.json().catch(() => ({}));
    await finish(response.ok, payload.error, true);
  }

  async function saveDetails(caption: string | null, event: string | null) {
    if (!current) return;
    setPending(true);
    const { error: rpcError } = await createClient().rpc("update_media", {
      p_asset: current.id,
      p_caption: caption,
      p_event: event,
    });
    await finish(!rpcError, rpcError?.message);
  }

  async function report() {
    if (!current) return;
    setPending(true);
    const { error: rpcError } = await createClient().rpc("report_media", { p_asset: current.id, p_reason: text });
    await finish(!rpcError, rpcError?.message);
  }

  if (photos.length === 0) return null;

  const actionSheet = current && (
<div className="fixed inset-0 z-[10000] flex items-end bg-black/50" role="dialog" aria-modal="true" aria-label="Photo actions" onClick={closeSheet}>
          <div
            className="w-full rounded-t-[24px] bg-popover p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] text-popover-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            {sheet === "menu" && (
              <ul className="space-y-1">
                <li>
                  <button type="button" className={sheetButton} disabled={pending} onClick={() => setHidden(!current.hidden)}>
                    {current.hidden ? "Move back to gallery" : "Move to hidden"}
                  </button>
                </li>
                {current.mine && (
                  <>
                    <li>
                      <button type="button" className={sheetButton} onClick={() => { setText(current.caption ?? ""); setSheet("caption"); }}>
                        Edit caption
                      </button>
                    </li>
                    <li>
                      <button type="button" className={sheetButton} onClick={() => { setEventId(current.eventId ?? ""); setSheet("attach"); }}>
                        Attach to an activity
                      </button>
                    </li>
                  </>
                )}
                <li>
                  <button type="button" className={sheetButton} onClick={() => { setText(""); setSheet("report"); }}>
                    Ask to remove
                  </button>
                </li>
                {current.mine && (
                  <li>
                    <button type="button" className={`${sheetButton} text-destructive`} onClick={() => setSheet("delete")}>
                      Delete photo
                    </button>
                  </li>
                )}
              </ul>
            )}

            {sheet === "caption" && (
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void saveDetails(text, current.eventId); }}>
                <label htmlFor="photo-caption" className="block text-[16px] font-semibold">Caption</label>
                <input id="photo-caption" className={controlClass} value={text} onChange={(e) => setText(e.target.value)} maxLength={280} autoFocus />
                <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending}>Save</Button>
              </form>
            )}

            {sheet === "attach" && (
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void saveDetails(current.caption, eventId || null); }}>
                <label htmlFor="photo-event" className="block text-[16px] font-semibold">Activity</label>
                <select id="photo-event" className={controlClass} value={eventId} onChange={(e) => setEventId(e.target.value)}>
                  <option value="">No activity</option>
                  {events.map((event) => (
                    <option key={event.id} value={event.id}>{event.label}</option>
                  ))}
                </select>
                <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending}>Save</Button>
              </form>
            )}

            {sheet === "report" && (
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void report(); }}>
                <label htmlFor="photo-report" className="block text-[16px] font-semibold">Why should it be removed?</label>
                <p className="text-sm text-muted-foreground">Next Up tells the group&apos;s owner and admins.</p>
                <textarea id="photo-report" className={`${controlClass} h-24 resize-none py-3`} value={text} onChange={(e) => setText(e.target.value)} maxLength={280} autoFocus />
                <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending || !text.trim()}>Send</Button>
              </form>
            )}

            {sheet === "delete" && (
              <div className="space-y-3">
                <p className="text-[16px] font-semibold">Delete this photo for everyone?</p>
                <p className="text-sm text-muted-foreground">This can&apos;t be undone. People keep the copies they already downloaded.</p>
                <Button variant="destructive" size="lg" className="h-12 w-full text-base" disabled={pending} onClick={remove}>
                  Delete photo
                </Button>
              </div>
            )}

            {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
            <Button variant="ghost" size="lg" className="mt-2 h-12 w-full text-base" onClick={closeSheet}>Cancel</Button>
          </div>
        </div>
  );

  return (
    <>
      <ul className="grid grid-cols-3 gap-1 overflow-hidden rounded-card sm:grid-cols-4">
        {photos.map((photo, i) => (
          <li key={photo.id} className="aspect-square bg-muted">
            <button
              type="button"
              onClick={() => {
                setIndex(i);
                void refreshHidden(photo);
              }}
              className="block size-full outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset"
              aria-label={`Open photo${photo.caption ? `: ${photo.caption}` : ""}, added by ${photo.uploaderName}`}
            >
              {photo.hidden ? (
                <HiddenThumb assetId={photo.id} />
              ) : (
                photo.thumbUrl && (
                  // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived link; must not be cached by the image optimizer
                  <img src={photo.thumbUrl} alt="" loading="lazy" className="size-full object-cover" />
                )
              )}
            </button>
          </li>
        ))}
      </ul>

      <Lightbox
        open={index !== null}
        index={index ?? 0}
        close={() => {
          setIndex(null);
          closeSheet();
        }}
        slides={photos.map((photo) => ({
          src: fresh[photo.id] ?? photo.displayUrl ?? photo.thumbUrl ?? BLANK,
          alt: photo.caption ?? "",
          width: photo.width,
          height: photo.height,
        }))}
        plugins={[Zoom]}
        zoom={{ maxZoomPixelRatio: 3 }}
        controller={{ closeOnPullDown: true }}
        on={{
          view: ({ index: shown }) => {
            setIndex(shown);
            void refreshHidden(photos[shown]);
          },
        }}
        toolbar={{
          buttons: [
            <button key="download" type="button" className="yarl__button" aria-label="Download" onClick={download}>
              <Download className="size-6" aria-hidden />
            </button>,
            ...(current && !current.hidden
              ? [
                  <button key="share" type="button" className="yarl__button" aria-label="Share" onClick={sharePhoto}>
                    <Share className="size-6" aria-hidden />
                  </button>,
                ]
              : []),
            <button key="more" type="button" className="yarl__button" aria-label="More actions" onClick={() => setSheet("menu")}>
              <Ellipsis className="size-6" aria-hidden />
            </button>,
            "close",
          ],
        }}
        render={{
          // The action sheet is drawn inside the viewer: the viewer blocks everything outside itself.
          controls: () => (current && sheet ? actionSheet : null),
          slideFooter: ({ slide }) => {
            const photo = photos.find((p) => (fresh[p.id] ?? p.displayUrl ?? p.thumbUrl) === slide.src);
            if (!photo) return null;
            return (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-5 pt-10 pb-[calc(env(safe-area-inset-bottom)+1rem)] text-white">
                {photo.caption && <p className="text-[16px]">{photo.caption}</p>}
                <p className="text-sm opacity-80">
                  {photo.uploaderName} · {photo.uploadedOn}
                </p>
              </div>
            );
          },
        }}
      />

    </>
  );
}
