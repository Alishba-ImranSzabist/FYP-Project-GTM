import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { ApiError } from "../../utils/ApiError.js";
import { IMAGE_SIZES, PromoReelScene } from "./promo.models.js";
import { checkReelQuota } from "./promo.quota.js";
import { generatePromoImage } from "./promo.image.js";

const exec = promisify(execFile);
const options = { windowsHide: true, maxBuffer: 1024 * 1024 };
export const REEL_STALE_MS = 15 * 60 * 1000;
const sceneSize = IMAGE_SIZES.Story;
const maxVideoBytes = 10 * 1024 * 1024;

export async function resolveReelRenderer() {
  let binary = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
  try {
    await exec(binary, ["-version"], { ...options, timeout: 5000 });
  } catch {
    if (process.env.FFMPEG_PATH?.trim()) throw new ApiError(503, "The configured FFmpeg executable is unavailable. Ask an administrator to check FFMPEG_PATH.");
    try {
      const { stdout } = await exec(process.env.OPENLEADS_PYTHON || "python",
        ["-c", "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"], { ...options, timeout: 10000 });
      binary = stdout.trim();
      await exec(binary, ["-version"], { ...options, timeout: 5000 });
    } catch {
      throw new ApiError(503, "FFmpeg is unavailable. Ask an administrator to install FFmpeg or imageio-ffmpeg.");
    }
  }
  const fonts = [
    process.env.FFMPEG_FONT_PATH,
    join(process.env.WINDIR || "C:/Windows", "Fonts", "arialbd.ttf"),
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
  ].filter(Boolean);
  try {
    const [{ stdout: filters }, { stdout: encoders }] = await Promise.all([
      exec(binary, ["-hide_banner", "-filters"], { ...options, timeout: 5000 }),
      exec(binary, ["-hide_banner", "-encoders"], { ...options, timeout: 5000 }),
    ]);
    if (!["drawtext", "zoompan", "fade"].every(filter => filters.includes(filter)) || !encoders.includes("libx264")) {
      throw new Error("Required FFmpeg filters or encoder are unavailable");
    }
    for (const font of fonts) {
      try { await access(font); return { binary, font }; } catch { /* Try the next installed font. */ }
    }
  } catch {
    throw new ApiError(503, "FFmpeg needs drawtext, zoompan, fade and the H.264 encoder. Ask an administrator to check the installation.");
  }
  throw new ApiError(503, "No rendering font is available. Ask an administrator to configure FFMPEG_FONT_PATH.");
}

function wrapText(text, maxChars) {
  const lines = [];
  let line = "";
  for (const word of String(text || "").trim().split(/\s+/)) {
    const chunks = Array.from(word.matchAll(new RegExp(`.{1,${maxChars}}`, "gu")), match => match[0]);
    for (const chunk of chunks) {
      const candidate = line ? `${line} ${chunk}` : chunk;
      if (Array.from(candidate).length > maxChars && line) {
        lines.push(line);
        line = chunk;
      } else line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines.join("\n");
}

export async function renderReel(renderer, scenes, images, { brandName, cta }) {
  const tempRoot = resolve(tmpdir());
  const directory = await mkdtemp(join(tempRoot, "gtm-reel-"));
  const run = args => exec(renderer.binary, ["-hide_banner", "-loglevel", "error", "-y", ...args],
    { ...options, cwd: directory, timeout: 75000 });
  try {
    await copyFile(renderer.font, join(directory, "font.ttf"));
    await writeFile(join(directory, "brand.txt"), wrapText(String(brandName || "").slice(0, 70), 28));
    await writeFile(join(directory, "cta.txt"), wrapText(cta, 24));
    const clips = [];
    for (let index = 0; index < 3; index += 1) {
      const input = `scene-${index}.img`, output = `clip-${index}.mp4`;
      await writeFile(join(directory, input), images[index]);
      await writeFile(join(directory, `text-${index}.txt`), wrapText(scenes[index].text, 20));
      const filters = [
        "scale=1440:2560:force_original_aspect_ratio=increase", "crop=1440:2560",
        "zoompan=z='min(zoom+0.0007,1.105)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=150:s=1080x1920:fps=30",
        "format=yuv420p",
        "drawbox=x=72:y=1060:w=936:h=690:color=black@0.72:t=fill",
        "drawtext=fontfile=font.ttf:textfile=brand.txt:expansion=none:fontcolor=white:fontsize=32:x=120:y=1110",
        `drawtext=fontfile=font.ttf:textfile=text-${index}.txt:expansion=none:fontcolor=white:fontsize=44:x=120:y=1210:line_spacing=12`,
        ...(index === 2 ? [
          "drawbox=x=120:y=1610:w=840:h=104:color=0xFDC64F:t=fill",
          "drawtext=fontfile=font.ttf:textfile=cta.txt:expansion=none:fontcolor=0x064B47:fontsize=30:x=(w-tw)/2:y=1610+(104-th)/2",
        ] : []),
        "fade=t=in:st=0:d=0.25", "fade=t=out:st=4.75:d=0.25",
      ];
      await run(["-filter_threads", "2", "-i", input, "-vf", filters.join(","), "-frames:v", "150",
        "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-maxrate", "2500k", "-bufsize", "5000k",
        "-threads", "2", "-pix_fmt", "yuv420p", output]);
      clips.push(output);
    }
    await writeFile(join(directory, "clips.txt"), clips.map(clip => `file '${clip}'`).join("\n"));
    await run(["-f", "concat", "-safe", "1", "-i", "clips.txt", "-c", "copy", "-movflags", "+faststart", "reel.mp4"]);
    const video = await readFile(join(directory, "reel.mp4"));
    if (video.length < 1024 || video.length > maxVideoBytes || video.toString("ascii", 4, 8) !== "ftyp") {
      throw new Error("Invalid or oversized MP4");
    }
    return { video, videoWidth: 1080, videoHeight: 1920, videoDuration: 15 };
  } catch (error) {
    console.warn("[Promotional reel] Rendering failed", { code: error.code, killed: Boolean(error.killed) });
    throw new ApiError(error.killed ? 504 : 502,
      error.killed ? "Reel rendering timed out. Your scene images are saved; retry the video."
        : "Reel rendering failed. Your scene images are saved; retry or ask an administrator to check FFmpeg.");
  } finally {
    if (dirname(directory) === tempRoot && basename(directory).startsWith("gtm-reel-")) {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export async function generatePromoReel({ item, userId, policy, onProgress }) {
  if (item.scenes?.length !== 3) throw ApiError.badRequest("The Reel requires three scenes. Regenerate the content.");
  const renderer = await resolveReelRenderer();
  const saved = await PromoReelScene.find({ userId, contentId: item._id });
  const images = new Map(saved.map(scene => [scene.index, scene.image]));
  await onProgress(images.size);
  await checkReelQuota(userId, policy, 3 - images.size, sceneSize);
  for (let index = 0; index < 3; index += 1) {
    if (!images.has(index)) {
      const { image } = await generatePromoImage({ userId, policy, imagePrompt: item.scenes[index].imagePrompt, size: sceneSize });
      await PromoReelScene.findOneAndUpdate({ userId, contentId: item._id, index },
        { $setOnInsert: { image } }, { upsert: true });
      images.set(index, image);
      await onProgress(images.size);
    }
  }
  return renderReel(renderer, item.scenes, [images.get(0), images.get(1), images.get(2)], item);
}
