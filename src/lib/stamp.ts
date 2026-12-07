// Lot-number stamp (Ploy doc 5 Dec 2026, row 7): an extra band at the bottom of a saved photo with the lot code and the
// server's time, e.g. "LOT-2612-0015 | 2026-12-07 22:12 +07" (ASCII only, Geist font, drawn by sharp). The browser's own
// Thai stamp (date, time, farm) is part of the picture and stays untouched; this band is added under it. Server only.
// Best effort: if sharp or the font fails the photo stays as it was, one line is logged, and the save never fails.
import path from "path";
import { after } from "next/server";
import { existsSync } from "fs";
import { eq, and, isNull } from "drizzle-orm";
import { db } from "./db";
import { packPhotos } from "./db/schema";

export const STAMP_FONT = () => process.env.STAMP_FONT || path.join(process.cwd(), "assets", "fonts", "Geist-Regular.ttf");

/** "2026-12-07 22:12 +07" in Bangkok time */
export function stampTime(d: Date = new Date()): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour === "24" ? "00" : p.hour}:${p.minute} +07`;
}
export const stampLine = (lot: string, d?: Date) => `${lot} | ${stampTime(d)}`;

let warned = false;
const warnOnce = (e: unknown) => { if (!warned) { warned = true; console.warn("[stamp] lot stamp skipped:", String((e as Error)?.message ?? e).slice(0, 200)); } };

/** The picture with a black band added at the bottom carrying the line. Returns the new bytes (same format). */
export async function stampImage(input: Buffer, line: string, fontfile: string = STAMP_FONT()): Promise<Buffer> {
  if (!existsSync(fontfile)) throw new Error(`font not found: ${path.basename(fontfile)}`);
  const sharp = (await import("sharp")).default;
  const img = sharp(input);
  const meta = await img.metadata();
  const w = meta.width ?? 0, h = meta.height ?? 0;
  if (!w || !h) throw new Error("not an image");
  const band = Math.max(28, Math.round(w * 0.045));
  const pad = Math.round(band * 0.25);
  const text = await sharp({ text: { text: `<span foreground="white">${line}</span>`, font: "Geist", fontfile, rgba: true, width: w - pad * 2, height: band - pad * 2, align: "left" } }).png().toBuffer();
  const out = img.extend({ bottom: band, background: "#000000" }).composite([{ input: text, left: pad, top: h + pad }]);
  return meta.format === "png" ? out.png().toBuffer() : out.jpeg({ quality: 88 }).toBuffer();
}

/** Stamps every photo of the lot that is not stamped yet (pack, harvest, label, receipt). Never throws. Returns how many
 *  were stamped. `src_hash` (the original file's hash) is not touched; a photo is stamped once (stamped_lot). */
export async function stampLotPhotos(lotId: string, opts: { fontfile?: string; now?: Date } = {}): Promise<number> {
  let done = 0;
  try {
    const rows = await db.select({ id: packPhotos.id, data: packPhotos.data, mime: packPhotos.mime }).from(packPhotos).where(and(eq(packPhotos.batchId, lotId), isNull(packPhotos.stampedLot)));
    for (const r of rows) {
      try {
        const out = await stampImage(Buffer.from(r.data, "base64"), stampLine(lotId, opts.now), opts.fontfile);
        // the guard on stamped_lot keeps two overlapping runs from stamping the same photo twice
        const u = await db.update(packPhotos).set({ data: out.toString("base64"), size: out.length, stampedLot: lotId }).where(and(eq(packPhotos.id, r.id), isNull(packPhotos.stampedLot))).returning({ id: packPhotos.id });
        done += u.length;
      } catch (e) { warnOnce(e); }
    }
  } catch (e) { warnOnce(e); }
  return done;
}

/** Stamp after the response is sent, so a save or an upload never waits for it (about 25 ms a 1280 px photo). */
export function stampLater(lotId: string): void {
  try { after(() => stampLotPhotos(lotId)); } catch (e) { warnOnce(e); }
}
