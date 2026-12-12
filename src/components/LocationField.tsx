"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LocateFixed, MapPinned, X, Loader2 } from "lucide-react";
import TileMap from "@/components/TileMap";
import { parseLatLng, isShortMapsLink } from "@/lib/latlng";

// One way to give a location everywhere in Corta (farm sign-up, farm settings, carrier branches, the recipient
// of a lot). Customers found typing coordinates hard (P'Ploy, 12 Dec 2026), so the field leads with two buttons:
//   ใช้ตำแหน่งปัจจุบัน  – the phone's location, in one tap;
//   ปักหมุดบนแผนที่     – a full-screen map with the pin fixed in the middle: move the map until the pin sits on
//                        the place (the Grab / LINE MAN way), with the nearest ตำบล named under it.
// Typing or pasting coordinates or a Google Maps link still works, below the buttons. The value stays the same
// "lat, lng" text the forms already send, so nothing changes on the server.

type Point = { lat: number; lng: number };
const fmt = (p: Point) => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
const THAILAND = { lat: 15.0, lng: 101.0 };

/** The phone's location as a promise; a Thai message on failure. */
export function locateHere(): Promise<Point & { accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation || (typeof window !== "undefined" && !window.isSecureContext)) {
      reject(new Error("อุปกรณ์หรือเบราว์เซอร์นี้หาตำแหน่งให้ไม่ได้ กดปักหมุดบนแผนที่แทนได้เลย"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: Math.round(pos.coords.latitude * 1e5) / 1e5, lng: Math.round(pos.coords.longitude * 1e5) / 1e5, accuracy: pos.coords.accuracy }),
      (err) => reject(new Error(err.code === 1
        ? "ยังไม่ได้อนุญาตให้ใช้ตำแหน่ง เปิดสิทธิ์ตำแหน่งให้เบราว์เซอร์ก่อน หรือปักหมุดบนแผนที่แทนได้"
        : "หาตำแหน่งไม่สำเร็จ ลองอีกครั้ง หรือปักหมุดบนแผนที่แทนได้")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  });
}

const roughNote = (accuracy: number) =>
  accuracy > 300 ? `ตำแหน่งจากโทรศัพท์อาจคลาดได้ราว ${accuracy >= 1000 ? `${Math.round(accuracy / 100) / 10} กม.` : `${Math.round(accuracy / 10) * 10} ม.`} ตรวจดูบนแผนที่อีกครั้ง` : "";

/** "ต.… อ.… จ.…" nearest to a point, asked from our own offline place list (debounced). */
function useNearPlace(p: Point | null, delay = 300): string {
  const [label, setLabel] = useState("");
  const key = p ? `${p.lat.toFixed(4)},${p.lng.toFixed(4)}` : "";
  useEffect(() => {
    if (!key) { setLabel(""); return; }
    let live = true;
    const t = setTimeout(() => {
      fetch(`/api/places?near=${key}`).then((r) => r.json()).then((j) => { if (live) setLabel(j.near?.label ?? ""); }).catch(() => { if (live) setLabel(""); });
    }, delay);
    return () => { live = false; clearTimeout(t); };
  }, [key, delay]);
  return label;
}

/** Full-screen on a phone, a dialog on a computer. The pin stays in the middle; the map moves under it. */
export function MapPicker({ start, hint, hintAddress, autoLocate = true, title = "ปักหมุดที่ตั้ง", onPick, onClose }: {
  /** the current pin, if any */
  start: Point | null;
  /** roughly where to look (e.g. the chosen ตำบล) when there is no pin yet */
  hint?: Point | null;
  /** an address to look up (offline, ตำบล level) when there is neither */
  hintAddress?: string;
  /** with nothing else to go on, ask the phone where it is */
  autoLocate?: boolean;
  title?: string;
  onPick: (p: Point) => void;
  onClose: () => void;
}) {
  const first = start ? { ...start, z: 16 } : hint ? { ...hint, z: 14 } : { ...THAILAND, z: 6 };
  const [view, setView] = useState({ ...first, key: 0 });
  const [mid, setMid] = useState<Point & { z: number }>(first);
  const [locating, setLocating] = useState(false);
  const [msg, setMsg] = useState("");
  const near = useNearPlace(mid.z >= 11 ? mid : null);
  const jump = (p: Point, z: number) => setView((v) => ({ lat: p.lat, lng: p.lng, z, key: v.key + 1 }));

  const here = async () => {
    setLocating(true); setMsg("");
    try {
      const p = await locateHere();
      jump(p, 17);
      setMsg(roughNote(p.accuracy));
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setLocating(false);
    }
  };

  // no pin yet: open at the address's ตำบล, else where the phone is
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (start || hint) return;
    const addr = (hintAddress ?? "").trim();
    (async () => {
      if (addr.length >= 4) {
        const j = await fetch(`/api/places?address=${encodeURIComponent(addr)}`).then((r) => r.json()).catch(() => null);
        const p = j?.point as (Point & { precision: string }) | null;
        if (p) { jump(p, p.precision === "subdistrict" ? 14 : 12); return; }
      }
      if (autoLocate) await here();
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    // first in line (capture), so Esc closes only the map, not a window the field sits in
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); closeRef.current(); } };
    window.addEventListener("keydown", k, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k, true); document.body.style.overflow = overflow; };
  }, []);

  const close = mid.z >= 12;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/45 sm:items-center sm:p-5" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="flex h-[100dvh] w-full flex-col bg-white sm:h-auto sm:max-w-2xl sm:rounded-2xl sm:shadow-2xl">
        <div className="flex items-center justify-between px-4 pb-2 pt-3 sm:px-5 sm:pt-4">
          <p className="text-[17px] font-bold text-slate-900">{title}</p>
          <button type="button" aria-label="ปิด" onClick={onClose} className="grid size-10 place-items-center rounded-full text-slate-500 hover:bg-slate-100"><X size={22} /></button>
        </div>
        <p className="px-4 pb-2 text-[13px] leading-5 text-slate-600 sm:px-5">เลื่อนแผนที่ให้หมุดสีแดงอยู่ตรงที่ตั้ง แล้วกด <b>ใช้ตำแหน่งนี้</b></p>
        <div className="min-h-[260px] flex-1 px-0 sm:h-[420px] sm:flex-none sm:px-5">
          <TileMap key={view.key} lat={view.lat} lng={view.lng} zoom={view.z} height="100%" onCenter={(lat, lng, z) => setMid({ lat, lng, z })} />
        </div>
        <div className="space-y-2.5 px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-3 sm:px-5 sm:pb-5">
          <div className="min-h-[40px]" aria-live="polite">
            {close ? (
              <>
                <p className="text-[14px] font-semibold text-slate-800">{near ? `ใกล้ ${near}` : "ตำแหน่งที่เลือก"}</p>
                <p className="text-[12px] tabular-nums text-slate-500">{fmt(mid)}</p>
              </>
            ) : (
              <p className="text-[13.5px] text-slate-600">ซูมเข้าใกล้อีกนิด ให้เห็นถนนหรือหมู่บ้าน จะได้ปักหมุดได้ตรง</p>
            )}
            {msg ? <p className="mt-1 text-[12.5px] leading-5 text-amber-700">{msg}</p> : null}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={here} disabled={locating}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-[10px] border border-slate-300 text-[14px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60">
              {locating ? <Loader2 size={17} className="animate-spin" /> : <LocateFixed size={17} />} {locating ? "กำลังหาตำแหน่ง…" : "ตำแหน่งปัจจุบัน"}
            </button>
            <button type="button" disabled={!close} onClick={() => onPick({ lat: mid.lat, lng: mid.lng })}
              className="h-12 rounded-[10px] bg-blue-600 text-[15px] font-semibold text-white hover:bg-blue-700 disabled:opacity-45">
              ใช้ตำแหน่งนี้
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The location input: two big buttons, a map preview once set, and the old text box for pasting. */
export default function LocationField({
  value, onChange, name, required = false, invalid = false, inputClassName = "", hint, hintAddress,
  here = "first", autoLocate = true, shortLinks = "unsupported", placeholder = "เช่น 18.78830, 98.98530", pickerTitle,
}: {
  value: string;
  /** "lat, lng", or the raw text while it is typed */
  onChange: (v: string) => void;
  name?: string;
  required?: boolean;
  invalid?: boolean;
  inputClassName?: string;
  hint?: Point | null;
  hintAddress?: string;
  /** where the "use where I am" button goes; false hides it (a recipient's address is not where you stand) */
  here?: "first" | "second" | false;
  autoLocate?: boolean;
  /** maps.app.goo.gl links: the form resolves them itself ("parent"), we ask /api/geocode ("resolve", signed-in
   *  pages only), or say to use the map instead ("unsupported", e.g. the public sign-up) */
  shortLinks?: "parent" | "resolve" | "unsupported";
  placeholder?: string;
  pickerTitle?: string;
}) {
  const pin = parseLatLng(value);
  const [picking, setPicking] = useState(false);
  const [locating, setLocating] = useState(false);
  const [msg, setMsg] = useState("");
  const [typing, setTyping] = useState(false);
  const near = useNearPlace(pin, 400);
  const typed = useRef(value);
  typed.current = value;

  async function useHere() {
    setLocating(true); setMsg("");
    try {
      const p = await locateHere();
      onChange(fmt(p));
      setMsg(roughNote(p.accuracy));
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setLocating(false);
    }
  }

  function onType(v: string) {
    setMsg("");
    setTyping(true); // "13.7367, 1" is already a valid pin: keep the box open until they are done
    const p = /https?:/.test(v) ? parseLatLng(v) : null;
    if (p) { onChange(fmt(p)); return; }
    onChange(v);
    if (!isShortMapsLink(v) || shortLinks === "parent") return;
    if (shortLinks === "unsupported") { setMsg("ลิงก์แบบย่อของ Google Maps ใช้ในหน้านี้ไม่ได้ กดปักหมุดบนแผนที่แทนได้เลย"); return; }
    setMsg("กำลังอ่านลิงก์…");
    fetch(`/api/geocode?link=${encodeURIComponent(v.trim())}`).then((r) => r.json()).then((j) => {
      if (typed.current !== v) return; // changed meanwhile
      if (j.point) { onChange(fmt(j.point)); setMsg(""); }
      else setMsg("ลิงก์นี้ไม่มีพิกัด กดปักหมุดบนแผนที่แทนได้เลย");
    }).catch(() => { if (typed.current === v) setMsg("อ่านลิงก์ไม่สำเร็จ กดปักหมุดบนแผนที่แทนได้เลย"); });
  }

  const hereBtn = here ? (
    <button key="here" type="button" onClick={useHere} disabled={locating}
      className={`inline-flex h-12 items-center justify-center gap-2 rounded-[10px] border bg-white px-3 text-[14px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 ${invalid && !pin ? "border-[#ee443f]" : "border-slate-300"}`}>
      {locating ? <Loader2 size={17} className="animate-spin text-blue-600" /> : <LocateFixed size={17} className="text-blue-600" />}
      {locating ? "กำลังหาตำแหน่ง…" : "ใช้ตำแหน่งปัจจุบัน"}
    </button>
  ) : null;
  const mapBtn = (
    <button key="map" type="button" onClick={() => { setMsg(""); setPicking(true); }}
      className={`inline-flex h-12 items-center justify-center gap-2 rounded-[10px] border bg-white px-3 text-[14px] font-medium text-slate-700 hover:bg-slate-50 ${invalid && !pin ? "border-[#ee443f]" : "border-slate-300"}`}>
      <MapPinned size={17} className="text-blue-600" /> ปักหมุดบนแผนที่
    </button>
  );
  const showInput = !pin || typing;

  return (
    <div className="space-y-2" data-location-field="">
      {pin ? (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <TileMap lat={pin.lat} lng={pin.lng} zoom={15} height={130} still />
          <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-medium text-slate-800">{near ? `ใกล้ ${near}` : "ปักหมุดแล้ว"}</p>
              <p className="text-[11.5px] tabular-nums text-slate-500">{fmt(pin)}</p>
            </div>
            <button type="button" onClick={() => { setMsg(""); setPicking(true); }} className="h-9 rounded-lg border border-slate-300 px-3 text-[13px] font-medium text-slate-700 hover:bg-slate-50">ย้ายหมุด</button>
            {!required ? <button type="button" onClick={() => { onChange(""); setMsg(""); setTyping(false); }} className="h-9 rounded-lg px-2 text-[13px] text-slate-500 hover:bg-slate-50">ลบ</button> : null}
          </div>
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {here === "second" ? [mapBtn, hereBtn] : [hereBtn, mapBtn]}
        </div>
      )}
      {msg ? <p className="text-[12.5px] leading-5 text-amber-700" aria-live="polite">{msg}</p> : null}
      {showInput ? (
        <input name={name} value={value} onChange={(e) => onType(e.target.value)} placeholder={pin ? placeholder : "หรือวางพิกัด / ลิงก์ Google Maps ตรงนี้"}
          aria-label="พิกัด (ละติจูด, ลองจิจูด) หรือลิงก์ Google Maps" inputMode="text" autoComplete="off"
          className={`${inputClassName} w-full`} />
      ) : (
        <>
          {name ? <input type="hidden" name={name} value={value} /> : null}
          <button type="button" onClick={() => setTyping(true)} className="text-[12px] text-slate-500 underline underline-offset-2 hover:text-slate-700">พิมพ์หรือวางพิกัดเอง</button>
        </>
      )}
      {picking ? createPortal(
        <MapPicker
          start={pin}
          hint={hint ?? null}
          hintAddress={hintAddress}
          autoLocate={autoLocate}
          title={pickerTitle}
          onClose={() => setPicking(false)}
          onPick={(p) => { onChange(fmt(p)); setMsg(""); setTyping(false); setPicking(false); }}
        />,
        document.body,
      ) : null}
    </div>
  );
}
