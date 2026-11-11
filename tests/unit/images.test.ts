import sharp from "sharp";
import { expect, test } from "vitest";
import { AVATAR_MAX_BYTES, processAvatar } from "@/server/images";

async function photo(format: "jpeg" | "png" | "webp", width = 900, height = 600): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#3366cc" } })
    .withExif({ IFD0: { Copyright: "secret-owner" }, IFD3: { GPSLatitudeRef: "N" } })
    [format]()
    .toBuffer();
}

test("a JPEG becomes a 512x512 WebP", async () => {
  const meta = await sharp(await processAvatar(await photo("jpeg"))).metadata();
  expect([meta.format, meta.width, meta.height]).toEqual(["webp", 512, 512]);
});

test("PNG and WebP are accepted too", async () => {
  for (const format of ["png", "webp"] as const) {
    const meta = await sharp(await processAvatar(await photo(format))).metadata();
    expect(meta.format, format).toBe("webp");
  }
});

test("EXIF data, including location, is removed", async () => {
  const input = await photo("jpeg");
  expect((await sharp(input).metadata()).exif).toBeDefined();
  const output = await processAvatar(input);
  expect((await sharp(output).metadata()).exif).toBeUndefined();
  expect(output.includes("secret-owner")).toBe(false);
});

test("a file that is not an image is refused, whatever it claims to be", async () => {
  await expect(processAvatar(Buffer.from("<svg onload=alert(1)>"))).rejects.toThrow("unsupported_image");
  await expect(processAvatar(Buffer.from("GIF89a" + "x".repeat(50)))).rejects.toThrow("unsupported_image");
  await expect(processAvatar(Buffer.alloc(0))).rejects.toThrow("unsupported_image");
});

test("a truncated image is refused instead of crashing", async () => {
  const broken = (await photo("jpeg")).subarray(0, 40);
  await expect(processAvatar(broken)).rejects.toThrow("unsupported_image");
});

test("a file over 8 MB is refused", async () => {
  await expect(processAvatar(Buffer.alloc(AVATAR_MAX_BYTES + 1))).rejects.toThrow("file_too_large");
});
