import { timingSafeEqual } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname } from "node:path";
import express, { ErrorRequestHandler, RequestHandler } from "express";
import multer from "multer";
import { dedupe, toCsv } from "./core";
import { readMedia } from "./ocr";

const API_KEY = process.env.API_KEY ?? "";
if (API_KEY.length < 24) throw new Error("API_KEY must be at least 24 characters");

const VIDEO = [".mp4", ".mov", ".avi", ".mkv", ".webm"];
const IMAGE = [".jpg", ".jpeg", ".png", ".webp", ".bmp"];

const auth: RequestHandler = (req, res, next) => {
  const given = Buffer.from(req.header("x-api-key") ?? "");
  const want = Buffer.from(API_KEY);
  if (given.length === want.length && timingSafeEqual(given, want)) return next();
  res.status(401).json({ error: "Unauthorized" });
};

const upload = multer({
  dest: tmpdir(),
  limits: { fileSize: Number(process.env.MAX_UPLOAD_MB ?? 200) * 1024 * 1024, files: 1 },
});

let busy = false;
const app = express();
app.use((req, res, next) => {
  res.set({
    "Access-Control-Allow-Origin": process.env.FRONTEND_URL ?? "",
    "Access-Control-Allow-Headers": "x-api-key",
  });
  if (req.method === "OPTIONS") return void res.sendStatus(204);
  next();
});
app.get("/health", (_req, res) => void res.json({ ok: true }));

app.post("/api/extract", auth, upload.single("file"), async (req, res, next) => {
  const file = req.file;
  if (!file) return void res.status(400).json({ error: "Send a file in the 'file' field" });
  const ext = extname(file.originalname).toLowerCase();
  try {
    if (![...VIDEO, ...IMAGE].includes(ext)) return void res.status(415).json({ error: "Unsupported file type" });
    if (busy) return void res.status(429).json({ error: "Busy, try again shortly" });
    busy = true;
    try {
      const records = dedupe(await readMedia(file.path, VIDEO.includes(ext)));
      if (req.query.format === "csv") return void res.attachment("contacts.csv").send(toCsv(records));
      res.json({ total: records.length, records });
    } finally {
      busy = false;
    }
  } catch (err) {
    next(err);
  } finally {
    await rm(file.path, { force: true });
  }
});

const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  console.error(err.message);
  const tooBig = err.code === "LIMIT_FILE_SIZE";
  res.status(tooBig ? 413 : 500).json({ error: tooBig ? "File too large" : "Processing failed" });
};
app.use(onError);
app.listen(Number(process.env.PORT ?? 4000));
