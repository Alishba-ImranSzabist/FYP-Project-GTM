import { ApiError } from "../../utils/ApiError.js";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7,
  0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function jpegDimensions(image) {
  if (image.at(-2) !== 0xff || image.at(-1) !== 0xd9) return null;
  let offset = 2;
  while (offset + 4 <= image.length) {
    if (image[offset++] !== 0xff) return null;
    while (image[offset] === 0xff) offset += 1;
    const marker = image[offset++];
    if ([0xda, 0xd9].includes(marker) || offset + 2 > image.length) return null;
    const length = image.readUInt16BE(offset);
    if (length < 2 || offset + length > image.length) return null;
    if (JPEG_FRAME_MARKERS.has(marker) && length >= 8) {
      return { width: image.readUInt16BE(offset + 5), height: image.readUInt16BE(offset + 3) };
    }
    offset += length;
  }
  return null;
}

function webpDimensions(image) {
  if (image.length < 30 || image.readUInt32LE(4) + 8 !== image.length) return null;
  const chunk = image.toString("ascii", 12, 16);
  if (chunk === "VP8X") return { width: image.readUIntLE(24, 3) + 1, height: image.readUIntLE(27, 3) + 1 };
  if (chunk === "VP8L" && image[20] === 0x2f) {
    const bits = image.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8 " && image[23] === 0x9d && image[24] === 0x01 && image[25] === 0x2a) {
    return { width: image.readUInt16LE(26) & 0x3fff, height: image.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

export function inspectGeneratedImage(image) {
  let mimeType;
  let dimensions;
  if (image.length >= 45 && image.subarray(0, 8).equals(PNG_SIGNATURE) &&
    image.readUInt32BE(8) === 13 && image.toString("ascii", 12, 16) === "IHDR" &&
    image.toString("ascii", image.length - 8, image.length - 4) === "IEND") {
    mimeType = "image/png";
    dimensions = { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
  } else if (image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff) {
    mimeType = "image/jpeg";
    dimensions = jpegDimensions(image);
  } else if (image.toString("ascii", 0, 4) === "RIFF" && image.toString("ascii", 8, 12) === "WEBP") {
    mimeType = "image/webp";
    dimensions = webpDimensions(image);
  }
  if (!dimensions || dimensions.width < 1 || dimensions.height < 1 ||
    dimensions.width > 4096 || dimensions.height > 4096) {
    throw new ApiError(502, "Image provider returned an incomplete or unsupported image.");
  }
  return { imageMimeType: mimeType, imageWidth: dimensions.width, imageHeight: dimensions.height };
}
