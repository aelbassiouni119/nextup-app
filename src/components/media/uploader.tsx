"use client";

import { ImagePlus, RotateCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";

type Item = { key: string; file: File; progress: number; status: "waiting" | "uploading" | "done" | "failed"; error?: string };

type Props = { groupId: string; eventId?: string; label?: string };

const SHRINK_ABOVE_BYTES = 3.5 * 1024 * 1024;
const SHRINK_TO_PX = 2560;

/**
 * Large photos are scaled down in the browser before sending, so one upload stays well under
 * the size limits of typical hosting. If the browser cannot read the file (some HEIC files
 * outside Safari), the original is sent and the server converts it.
 */
async function shrink(file: File): Promise<Blob> {
  if (file.size <= SHRINK_ABOVE_BYTES) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, SHRINK_TO_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

function send(body: FormData, onProgress: (fraction: number) => void): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/v1/media");
    request.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    request.onload = () => {
      if (request.status === 201) return resolve({ ok: true });
      let code: string | undefined;
      try {
        code = JSON.parse(request.responseText).error;
      } catch {
        // not JSON: fall through to the generic message
      }
      // 413 can also come from the hosting platform, without a JSON body.
      const known = request.status === 413 ? "photo_too_large" : code === "unsupported_image" ? "unsupported_photo" : code;
      resolve({ ok: false, error: known });
    };
    request.onerror = () => resolve({ ok: false, error: "network" });
    request.send(body);
  });
}

/** Pick several photos (or take one with the camera) and watch each one go up. */
export function Uploader({ groupId, eventId, label = "Add photos" }: Props) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const busy = items.some((i) => i.status === "uploading" || i.status === "waiting");

  const patch = (key: string, change: Partial<Item>) =>
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)));

  async function upload(item: Item) {
    patch(item.key, { status: "uploading", progress: 0, error: undefined });
    const body = new FormData();
    body.append("file", await shrink(item.file), item.file.name);
    body.append("groupId", groupId);
    if (eventId) body.append("eventId", eventId);
    const result = await send(body, (fraction) => patch(item.key, { progress: fraction }));
    patch(
      item.key,
      result.ok
        ? { status: "done", progress: 1 }
        : {
            status: "failed",
            error: result.error === "network" ? "No connection. Try again." : messageFor(result.error),
          },
    );
    return result.ok;
  }

  async function start(files: FileList | null) {
    if (!files?.length) return;
    const added: Item[] = [...files].map((file, i) => ({ key: `${Date.now()}-${i}`, file, progress: 0, status: "waiting" }));
    setItems((current) => [...current.filter((item) => item.status !== "done"), ...added]);
    if (input.current) input.current.value = "";

    // One at a time: steadier on a phone connection, and the order stays as picked.
    let anyOk = false;
    for (const item of added) anyOk = (await upload(item)) || anyOk;
    if (anyOk) router.refresh();
  }

  async function retry(item: Item) {
    if (await upload(item)) router.refresh();
  }

  return (
    <div>
      <input
        ref={input}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        className="sr-only"
        aria-label="Choose photos to add"
        onChange={(e) => start(e.target.files)}
      />
      <Button size="lg" className="h-12 w-full text-base" onClick={() => input.current?.click()} disabled={busy}>
        <ImagePlus aria-hidden />
        {busy ? "Uploading…" : label}
      </Button>

      {items.length > 0 && (
        <ul className="mt-3 space-y-2" aria-live="polite">
          {items.map((item) => (
            <li key={item.key} className="rounded-[14px] bg-muted px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="truncate">{item.file.name}</span>
                {item.status === "failed" ? (
                  <button
                    type="button"
                    onClick={() => retry(item)}
                    className="flex h-9 shrink-0 items-center gap-1 rounded-lg px-2 font-medium text-primary"
                  >
                    <RotateCw className="size-4" aria-hidden />
                    Retry
                  </button>
                ) : (
                  <span className="shrink-0 text-muted-foreground">
                    {item.status === "done" ? "Added" : item.status === "waiting" ? "Waiting" : `${Math.round(item.progress * 100)}%`}
                  </span>
                )}
              </div>
              {item.status === "uploading" && (
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-background" aria-hidden>
                  <div className="h-full bg-primary transition-[width]" style={{ width: `${item.progress * 100}%` }} />
                </div>
              )}
              {item.error && (
                <p role="alert" className="mt-1 text-destructive">
                  {item.error}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
