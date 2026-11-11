import "server-only";
import sharp from "sharp";

export const AVATAR_MAX_BYTES = 8 * 1024 * 1024;
const AVATAR_SIZE = 512;

type ImageType = "jpeg" | "png" | "webp";

/**
 * Identifies an image by its leading bytes. The file name and the browser's declared
 * type are not trusted: both are chosen by whoever uploads.
 */
function detectImageType(bytes: Buffer): ImageType | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

/**
 * Turns an uploaded picture into a square 512px WebP avatar.
 * Re-encoding drops all metadata, including GPS location and camera details.
 * Throws an Error whose message is an application error code.
 */
export async function processAvatar(bytes: Buffer): Promise<Buffer> {
  if (bytes.length > AVATAR_MAX_BYTES) throw new Error("file_too_large");
  if (!detectImageType(bytes)) throw new Error("unsupported_image");

  try {
    return await sharp(bytes, { limitInputPixels: 50_000_000 })
      .rotate() // apply the camera's orientation before it is discarded with the metadata
      .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: "cover" })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    throw new Error("unsupported_image");
  }
}
