import sharp from "sharp";
import { HttpError } from "./http.js";

/**
 * Normalises an upload: applies EXIF rotation, re-encodes as JPEG and drops all metadata
 * (so phone GPS coordinates in EXIF are never stored). Returns a display image and a thumbnail.
 */
export async function normaliseImage(input: Buffer): Promise<{ image: Buffer; thumb: Buffer }> {
  try {
    const base = sharp(input, { limitInputPixels: 50_000_000, failOn: "error" }).rotate();
    const image = await base
      .clone()
      .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    const thumb = await base.clone().resize({ width: 256, height: 256, fit: "cover" }).jpeg({ quality: 75 }).toBuffer();
    return { image, thumb };
  } catch {
    throw new HttpError(422, "That file isn't a supported image. Use a JPEG, PNG or WebP photo.", "bad_image");
  }
}
