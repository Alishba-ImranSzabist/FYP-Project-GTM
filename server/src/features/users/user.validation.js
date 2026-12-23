import { z } from "zod";
import { fullNameSchema, companyNameSchema } from "../auth/auth.validation.js";
import { USER_ROLES } from "./user.model.js";
import { validate } from "../../middleware/validate.js";

const avatarPattern = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

function validAvatar(value) {
  const match = avatarPattern.exec(value);
  if (!match) return false;
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.toString("base64") !== match[2]) return false;
  switch (match[1]) {
    case "jpeg": return bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
    case "png": return bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.toString("ascii", 12, 16) === "IHDR" && bytes.toString("ascii", bytes.length - 8, bytes.length - 4) === "IEND";
    case "webp": return bytes.length >= 20 && bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP" && bytes.readUInt32LE(4) + 8 === bytes.length;
    default: return false;
  }
}

export const updateProfileSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    companyName: companyNameSchema.optional(),
    // Profile photo: a small image data URL (client resizes to ~400px first), or null to remove it.
    avatar: z
      .string()
      .max(600_000, "Image is too large — please use a smaller photo.")
      .refine(validAvatar, "Upload a valid JPG, PNG or WebP image.")
      .nullable()
      .optional(),
  })
  .strict();

export const adminProfileUpdateSchema = updateProfileSchema.extend({ companyName: companyNameSchema.nullable().optional() });

export const validateAccountProfile = (req, res, next) => validate(
  req.user?.role === USER_ROLES.ADMIN ? adminProfileUpdateSchema : updateProfileSchema,
)(req, res, next);

export const listUsersSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
