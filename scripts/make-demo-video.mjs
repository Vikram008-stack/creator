/**
 * Stitch the captioned frames from tests/demo/demo-video.spec.ts into a WebM video.
 * Every frame is held for its share of the target length (default 90 s).
 * Uses Playwright's bundled ffmpeg (npx playwright install ffmpeg).
 * Usage: node scripts/make-demo-video.mjs [seconds] [out.webm]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const target = Number(process.argv[2] ?? 90);
const out = process.argv[3] ?? "docs/demo/glowleaf-demo.webm";
const dir = "test-results/demo-frames";
const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
const total = manifest.reduce((s, f) => s + f.seconds, 0);
const FPS = 4;

const pwDir = path.join(os.homedir(), "AppData", "Local", "ms-playwright");
const ffDir = fs.readdirSync(pwDir).find((d) => d.startsWith("ffmpeg"));
const ffmpeg = path.join(pwDir, ffDir, process.platform === "win32" ? "ffmpeg-win64.exe" : "ffmpeg-linux");
fs.mkdirSync(path.dirname(out), { recursive: true });

const args = ["-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "pipe:0", "-y", "-an", "-r", String(FPS), "-c:v", "libvpx-vp9", "-b:v", "700k", "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1", out];
const ff = spawn(ffmpeg, args, { stdio: ["pipe", "inherit", "inherit"] });
let written = 0;
for (const f of manifest) {
  const buf = fs.readFileSync(f.file);
  const n = Math.max(1, Math.round((f.seconds / total) * target * FPS));
  for (let i = 0; i < n; i += 1) {
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
    written += 1;
  }
}
ff.stdin.end();
ff.on("close", (code) => {
  const size = fs.existsSync(out) ? fs.statSync(out).size : 0;
  console.log(`ffmpeg exit ${code}: ${manifest.length} frames, ${(written / FPS).toFixed(1)} s, ${(size / 1e6).toFixed(1)} MB -> ${out}`);
});
