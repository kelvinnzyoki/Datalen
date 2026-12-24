import { randomUUID, timingSafeEqual } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import express, { ErrorRequestHandler, RequestHandler } from "express";
import { dedupe } from "./core";
import { readMedia } from "./ocr";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const API_KEY = env("API_KEY");
if (API_KEY.length < 24) throw new Error("API_KEY must be at least 24 characters");
const Bucket = env("STORAGE_BUCKET");
const MAX_BYTES = Number(process.env.MAX_UPLOAD_MB ?? 200) * 1024 * 1024;

const s3 = new S3Client({
  region: "auto",
  endpoint: env("STORAGE_ENDPOINT"),
  credentials: { accessKeyId: env("STORAGE_ACCESS_KEY"), secretAccessKey: env("STORAGE_SECRET_KEY") },
  requestChecksumCalculation: "WHEN_REQUIRED",
});

const VIDEO = [".mp4", ".mov", ".avi", ".mkv", ".webm"];
const IMAGE = [".jpg", ".jpeg", ".png", ".webp", ".bmp"];
const KEY = /^uploads\/[0-9a-f-]{36}\.[a-z0-9]{3,4}$/;

const auth: RequestHandler = (req, res, next) => {
  const given = Buffer.from(req.header("x-api-key") ?? "");
  const want = Buffer.from(API_KEY);
  if (given.length === want.length && timingSafeEqual(given, want)) return next();
  res.status(401).json({ error: "Wrong access key" });
};

const app = express();
app.use((req, res, next) => {
  res.set({
    "Access-Control-Allow-Origin": process.env.FRONTEND_URL ?? "",
    "Access-Control-Allow-Headers": "x-api-key, content-type",
  });
  if (req.method === "OPTIONS") return void res.sendStatus(204);
  next();
});
app.get("/health", (_req, res) => void res.json({ ok: true }));
app.use("/api", auth, express.json());

app.post("/api/uploads", async (req, res, next) => {
  try {
    const ext = extname(String(req.body?.name ?? "")).toLowerCase();
    const size = Number(req.body?.size);
    if (![...VIDEO, ...IMAGE].includes(ext)) return void res.status(415).json({ error: "Unsupported file type" });
    if (!Number.isInteger(size) || size < 1 || size > MAX_BYTES)
      return void res.status(413).json({ error: "File is empty or too large" });
    const key = `uploads/${randomUUID()}${ext}`;
    const url = await getSignedUrl(s3, new PutObjectCommand({ Bucket, Key: key, ContentLength: size }), {
      expiresIn: 600,
    });
    res.json({ key, url });
  } catch (err) {
    next(err);
  }
});

app.post("/api/extract", async (req, res, next) => {
  const key = String(req.body?.key ?? "");
  const ext = extname(key);
  if (!KEY.test(key) || ![...VIDEO, ...IMAGE].includes(ext))
    return void res.status(400).json({ error: "Invalid upload" });
  const path = join(tmpdir(), `${randomUUID()}${ext}`);
  try {
    const object = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
    await pipeline(object.Body as Readable, createWriteStream(path));
    const records = dedupe(await readMedia(path, VIDEO.includes(ext)));
    res.json({ total: records.length, records });
  } catch (err) {
    next(err);
  } finally {
    await rm(path, { force: true });
    await s3.send(new DeleteObjectCommand({ Bucket, Key: key })).catch((e) => console.error(e.message));
  }
});

const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  console.error(err.message);
  res.status(500).json({ error: "Processing failed. Try a shorter clip." });
};
app.use(onError);
app.listen(Number(process.env.PORT ?? 80));
