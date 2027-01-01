/**
 * Decides which content type an uploaded file is stored with. The type follows the checked
 * extension and the file's bytes; nothing the client declares (data URL prefix, multipart or PUT
 * header) takes part, because object storage serves whatever type it was given.
 */
import { lookup } from "mime-types";
import path from "path";

import { sanitizeSVG } from "./utils";

// Not application/octet-stream: SeaweedFS replaces it with a guess from the key extension.
export const OPAQUE_TYPE = "binary/octet-stream";

// Enough for every signature below, including the brand list of an ISO base media file.
export const SIGNATURE_LENGTH = 64;

const startsWith = (content: Buffer, bytes: number[], offset = 0): boolean =>
  content.length >= offset + bytes.length && bytes.every((byte, i) => content[offset + i] === byte);

const ascii = (content: Buffer, start: number, end: number): string =>
  content.subarray(start, end).toString("latin1");

/** AVIF and HEIF name their format in the major or a compatible brand of the leading "ftyp" box. */
function hasFtypBrand(content: Buffer, brands: string[]): boolean {
  if (content.length < 12 || ascii(content, 4, 8) !== "ftyp") return false;
  const end = Math.min(content.readUInt32BE(0), content.length);
  if (brands.includes(ascii(content, 8, 12))) return true;
  for (let offset = 16; offset + 4 <= end; offset += 4) {
    if (brands.includes(ascii(content, offset, offset + 4))) return true;
  }
  return false;
}

const isJpeg = (content: Buffer) => startsWith(content, [0xff, 0xd8, 0xff]);
const isTiff = (content: Buffer) =>
  startsWith(content, [0x49, 0x49, 0x2a, 0x00]) || startsWith(content, [0x4d, 0x4d, 0x00, 0x2a]);
const isHeif = (content: Buffer) => hasFtypBrand(content, ["heic", "heix", "hevc", "mif1", "msf1"]);

/** Raster image signatures by file extension. An image extension not listed here is never verified. */
const RASTER_SIGNATURES = new Map<string, (content: Buffer) => boolean>([
  ["png", content => startsWith(content, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  ["jpg", isJpeg],
  ["jpeg", isJpeg],
  ["jpe", isJpeg],
  ["gif", content => ["GIF87a", "GIF89a"].includes(ascii(content, 0, 6))],
  ["webp", content => ascii(content, 0, 4) === "RIFF" && ascii(content, 8, 12) === "WEBP"],
  ["bmp", content => ascii(content, 0, 2) === "BM"],
  ["ico", content => startsWith(content, [0x00, 0x00, 0x01, 0x00])],
  ["tif", isTiff],
  ["tiff", isTiff],
  ["avif", content => hasFtypBrand(content, ["avif", "avis"])],
  ["heic", isHeif],
  ["heif", isHeif],
]);

/**
 * Types the app shows in the browser: media, PDF, plain data and the office documents its file
 * preview opens. Everything else (HTML, XML, archives, unknown) is a plain download.
 */
const DISPLAYABLE_TYPES =
  /^(audio|video)\/|^text\/(plain|csv)$|^application\/(pdf|json|msword|vnd\.ms-excel|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation))$/;

/** A path separator hides the real extension: local storage saves "x.js/" as "x.js". */
export function isSafeFileName(fileName: unknown): fileName is string {
  return typeof fileName === "string" && fileName.length > 0 && !/[/\\]/.test(fileName);
}

/** The base64 part of a data URL. The prefix is dropped unread, whatever its form. */
export function decodeBase64Payload(data: string): Buffer {
  // Base64 has no commas, while a prefix may: data:video/webm;codecs="vp8,opus";base64,...
  return Buffer.from(data.slice(data.lastIndexOf(",") + 1), "base64");
}

export function isVerifiedImage(extension: string, content: Buffer): boolean {
  return RASTER_SIGNATURES.get(extension.toLowerCase())?.(content) ?? false;
}

/** For image fields sent without a file name: the extension the bytes prove, out of the allowed ones. */
export function detectImageExtension(content: Buffer, allowed: string[]): string | null {
  return allowed.find(extension => isVerifiedImage(extension, content)) ?? null;
}

const SERVICE_IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp"];

/** Service images: the name must say which image it is and the bytes must agree. */
export function serviceImageRejection(imageName: unknown, imageData: unknown): string | null {
  const extension = isSafeFileName(imageName) ? path.extname(imageName).slice(1).toLowerCase() : "";
  const isImage =
    SERVICE_IMAGE_EXTENSIONS.includes(extension) &&
    typeof imageData === "string" &&
    isVerifiedImage(extension, decodeBase64Payload(imageData));
  return isImage ? null : "Only JPEG, PNG, GIF, and WebP images are allowed";
}

/** The type for a file that is stored as is. SVG needs sanitizing first: see prepareContent. */
function contentTypeFor(extension: string, head: Buffer): string {
  const type = lookup(`file.${extension}`) || OPAQUE_TYPE;
  if (type.startsWith("image/")) return isVerifiedImage(extension, head) ? type : OPAQUE_TYPE;
  return DISPLAYABLE_TYPES.test(type) ? type : OPAQUE_TYPE;
}

/**
 * The bytes and type to store for a file with this extension. `content` may be just the first
 * SIGNATURE_LENGTH bytes unless the extension is "svg", whose whole document gets sanitized.
 */
export function prepareContent(extension: string, content: Buffer): { content: Buffer; contentType: string } {
  const ext = extension.toLowerCase();
  if (ext === "svg") {
    return {
      content: Buffer.from(sanitizeSVG(content.toString("utf-8")), "utf-8"),
      contentType: "image/svg+xml",
    };
  }
  return { content, contentType: contentTypeFor(ext, content) };
}
