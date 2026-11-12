import { readFileSync } from "node:fs";
import sharp from "sharp";
import { expect, test } from "vitest";
import { PHOTO_MAX_BYTES, processPhoto } from "@/server/media/process";

async function photo(format: "jpeg" | "png" | "webp", width = 5000, height = 3000): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#cc5533" } })
    .withExif({ IFD0: { Copyright: "secret-owner" }, IFD3: { GPSLatitudeRef: "N" } })
    [format]()
    .toBuffer();
}

const meta = (buffer: Buffer) => sharp(buffer).metadata();

test("JPEG, PNG and WebP produce an original, a display size and a thumbnail within their limits", async () => {
  for (const format of ["jpeg", "png", "webp"] as const) {
    const out = await processPhoto(await photo(format));
    const [original, display, thumb] = await Promise.all([meta(out.original), meta(out.display), meta(out.thumb)]);
    expect([original.format, original.width, original.height], format).toEqual(["jpeg", 4096, 2458]);
    expect([display.format, display.width], format).toEqual(["webp", 2048]);
    expect([thumb.format, thumb.width, thumb.height], format).toEqual(["webp", 400, 400]);
    expect([out.width, out.height], format).toEqual([4096, 2458]);
  }
});

test("a small photo is not enlarged", async () => {
  const out = await processPhoto(await photo("jpeg", 800, 600));
  expect([(await meta(out.original)).width, (await meta(out.display)).width]).toEqual([800, 800]);
});

test("an iPhone HEIC photo is accepted and comes out as JPEG and WebP", async () => {
  const out = await processPhoto(readFileSync("tests/fixtures/sample.heic"));
  expect((await meta(out.original)).format).toBe("jpeg");
  expect((await meta(out.display)).format).toBe("webp");
  expect([out.width, out.height]).toEqual([1200, 800]);
});

test("location and camera data are gone from all three outputs", async () => {
  const input = await photo("jpeg", 1000, 800);
  expect((await meta(input)).exif).toBeDefined();
  const out = await processPhoto(input);
  for (const buffer of [out.original, out.display, out.thumb]) {
    expect((await meta(buffer)).exif).toBeUndefined();
    expect(buffer.includes("secret-owner")).toBe(false);
  }
});

test("a sideways phone photo comes out upright", async () => {
  const sideways = await sharp({ create: { width: 800, height: 400, channels: 3, background: "#123456" } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  const out = await processPhoto(sideways);
  expect([out.width, out.height]).toEqual([400, 800]);
});

test("files that are not photos are refused, whatever they are called", async () => {
  const fakes = [
    Buffer.from("<html><script>alert(1)</script></html>"),
    Buffer.from("GIF89a" + "x".repeat(100)),
    Buffer.alloc(0),
    (await photo("jpeg", 600, 400)).subarray(0, 60),
    readFileSync("tests/fixtures/sample.heic").subarray(0, 200),
  ];
  for (const fake of fakes) {
    await expect(processPhoto(fake)).rejects.toThrow("unsupported_image");
  }
});

test("a file over 25 MB is refused", async () => {
  await expect(processPhoto(Buffer.alloc(PHOTO_MAX_BYTES + 1))).rejects.toThrow("file_too_large");
});

test("a HEIC file that claims enormous dimensions is refused before it is decoded", async () => {
  const bytes = Buffer.from(readFileSync("tests/fixtures/sample.heic"));
  const ispe = bytes.indexOf("ispe");
  expect(ispe).toBeGreaterThan(0);
  bytes.writeUInt32BE(30000, ispe + 8);
  bytes.writeUInt32BE(30000, ispe + 12);
  const started = Date.now();
  await expect(processPhoto(bytes)).rejects.toThrow("unsupported_image");
  expect(Date.now() - started).toBeLessThan(1000);
});

test("a photo with more than 50 million pixels is refused", async () => {
  const huge = await sharp({ create: { width: 9000, height: 6000, channels: 3, background: "#000" } }).png({ compressionLevel: 9 }).toBuffer();
  await expect(processPhoto(huge)).rejects.toThrow("unsupported_image");
});
