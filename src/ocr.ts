import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { extract, Sighting } from "./core";

const run = promisify(execFile);
const FPS = 2;

export async function readMedia(path: string, isVideo: boolean): Promise<Sighting[]> {
  const dir = await mkdtemp(join(tmpdir(), "frames-"));
  try {
    const filter = `${isVideo ? `fps=${FPS},` : ""}scale=iw*2:-1,format=gray`;
    await run("ffmpeg", [
      "-v", "error", "-protocol_whitelist", "file",
      ...(isVideo ? ["-t", "300"] : []),
      "-i", path, "-vf", filter,
      ...(isVideo ? [] : ["-frames:v", "1"]),
      "-q:v", "3", join(dir, "%06d.jpg"),
    ], { timeout: 300_000 });

    const sightings: Sighting[] = [];
    const frames = (await readdir(dir)).sort();
    for (const [i, frame] of frames.entries()) {
      const { stdout } = await run("tesseract", [join(dir, frame), "stdout", "--psm", "6"], {
        timeout: 60_000,
        maxBuffer: 5_000_000,
      });
      sightings.push(...extract(stdout, isVideo ? i / FPS : 0));
    }
    return sightings;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
