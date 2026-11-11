import "server-only";
import convertHeic from "heic-convert";
import sharp from "sharp";

export const PHOTO_MAX_BYTES = 25 * 1024 * 1024;

const ORIGINAL_MAX = 4096; // the copy people download
const DISPLAY_MAX = 2048; // the copy shown full screen
const THUMB_SIZE = 400; // the square shown in grids

type PhotoType = "jpeg" | "png" | "webp" | "heic";

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "mif1", "msf1"]);

/**
 * Identifies a photo by its leading bytes. The file name and the type the browser declares
 * are chosen by whoever uploads, so they are not trusted.
 */
function detectPhotoType(bytes: Buffer): PhotoType | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (bytes.toString("ascii", 4, 8) === "ftyp" && HEIC_BRANDS.has(bytes.toString("ascii", 8, 12))) return "heic";
  return null;
}

export type ProcessedPhoto = {
  original: Buffer;
  display: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
};

/**
 * Turns an uploaded photo into the three files the app stores.
 *
 * Every output is re-encoded from pixels, which drops all metadata: GPS location, camera
 * model, timestamps. iPhone HEIC photos are converted so that every browser can show them.
 * Throws an Error whose message is an application error code.
 */
export async function processPhoto(bytes: Buffer): Promise<ProcessedPhoto> {
  if (bytes.length > PHOTO_MAX_BYTES) throw new Error("file_too_large");
  const type = detectPhotoType(bytes);
  if (!type) throw new Error("unsupported_image");

  try {
    const source =
      type === "heic"
        ? Buffer.from(await convertHeic({ buffer: bytes as unknown as ArrayBufferLike, format: "JPEG", quality: 0.92 }))
        : bytes;

    // `rotate()` applies the orientation the camera recorded, before that record is dropped.
    const upright = () => sharp(source, { limitInputPixels: 100_000_000, failOn: "error" }).rotate();

    const [original, display, thumb] = await Promise.all([
      upright().resize(ORIGINAL_MAX, ORIGINAL_MAX, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true }),
      upright().resize(DISPLAY_MAX, DISPLAY_MAX, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(),
      upright().resize(THUMB_SIZE, THUMB_SIZE, { fit: "cover" }).webp({ quality: 78 }).toBuffer(),
    ]);

    return { original: original.data, display, thumb, width: original.info.width, height: original.info.height };
  } catch {
    throw new Error("unsupported_image");
  }
}
