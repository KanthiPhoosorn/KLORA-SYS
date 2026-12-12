"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Minus } from "lucide-react";

// A small slippy map on OpenStreetMap tiles — no library. Tiles: © OpenStreetMap contributors (light, interactive use).
// Three ways to use it:
//   - show a pin (`lat`/`lng`), e.g. a branch's พิกัดที่ตั้ง for the head office to review (`still` = no panning);
//   - `onPick`: a tap sets the pin, dragging pans;
//   - `onCenter`: the pin stays in the middle and the map moves under it (the Grab / LINE MAN way): drag, pinch or
//     scroll, or tap a spot to bring it to the middle; every stop reports the middle point.
// The map re-centres only when `lat`/`lng` change from outside (typed coordinates, current location).
const T = 256;
const worldPx = (z: number) => T * 2 ** z;
const toPx = (lat: number, lng: number, z: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * worldPx(z), y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * worldPx(z) };
};
const toLatLng = (x: number, y: number, z: number) => {
  const n = Math.PI - (2 * Math.PI * y) / worldPx(z);
  return { lat: (180 / Math.PI) * Math.atan(Math.sinh(n)), lng: (x / worldPx(z)) * 360 - 180 };
};
const round = (v: number) => Math.round(v * 1e5) / 1e5;
const wrapLng = (v: number) => ((v + 540) % 360) - 180;
const MIN_Z = 5, MAX_Z = 18;

function PinSvg({ style }: { style?: React.CSSProperties }) {
  return (
    <svg aria-hidden className="pointer-events-none absolute drop-shadow" width="30" height="40" viewBox="0 0 30 40" style={style}>
      <path d="M15 0C6.7 0 0 6.6 0 14.8 0 25.9 15 40 15 40s15-14.1 15-25.2C30 6.6 23.3 0 15 0z" fill="#dc2626" />
      <circle cx="15" cy="14.5" r="5.5" fill="#fff" />
    </svg>
  );
}

export default function TileMap({ lat, lng, pin = true, zoom: z0 = 14, height = 240, onPick, onCenter, still = false, caption }: {
  /** the pin (and where the map opens) */
  lat: number; lng: number;
  pin?: boolean;
  zoom?: number;
  /** a number of px, or any CSS height (e.g. "50dvh") */
  height?: number | string;
  /** tap/click → new pin position */
  onPick?: (lat: number, lng: number) => void;
  /** centre-pin mode: called with the middle of the map (and the zoom) after every move */
  onCenter?: (lat: number, lng: number, zoom: number) => void;
  /** a picture only: no panning or zooming */
  still?: boolean;
  caption?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [z, setZ] = useState(z0);
  const [center, setCenter] = useState(() => toPx(lat, lng, z0));
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean; slop: number } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number } | null>(null);
  const live = useRef({ center, z });
  live.current = { center, z };
  const centerMode = !!onCenter;
  const report = useRef(onCenter);
  report.current = onCenter;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  // a new pin from outside (typed coordinates, current location) re-centres the map
  useEffect(() => { setCenter(toPx(lat, lng, live.current.z)); }, [lat, lng]);

  const tell = (c: { x: number; y: number }, zz: number) => {
    if (!report.current) return;
    const ll = toLatLng(c.x, c.y, zz);
    report.current(round(ll.lat), round(wrapLng(ll.lng)), zz);
  };

  function zoomTo(nz: number) {
    const { center: c0, z: zNow } = live.current;
    const zz = Math.max(MIN_Z, Math.min(MAX_Z, nz));
    if (zz === zNow) return;
    const c = toLatLng(c0.x, c0.y, zNow);
    const next = toPx(c.lat, c.lng, zz);
    setZ(zz);
    setCenter(next);
  }

  // mouse wheel / trackpad zoom, only on maps people work with (never on a picture inside a scrolling page)
  useEffect(() => {
    const el = box.current;
    if (!el || still || (!onPick && !centerMode)) return;
    let last = 0;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const now = Date.now();
      if (now - last < 180 || Math.abs(e.deltaY) < 2) return;
      last = now;
      zoomTo(live.current.z + (e.deltaY < 0 ? 1 : -1));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [still, onPick, centerMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const { w, h } = size;
  const left = center.x - w / 2, top = center.y - h / 2;
  const n = 2 ** z;
  const tiles: { key: string; src: string; x: number; y: number }[] = [];
  if (w && h) {
    for (let ty = Math.floor(top / T); ty <= Math.floor((top + h) / T); ty++) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = Math.floor(left / T); tx <= Math.floor((left + w) / T); tx++) {
        const wx = ((tx % n) + n) % n;
        tiles.push({ key: `${z}/${tx}/${ty}`, src: `https://tile.openstreetmap.org/${z}/${wx}/${ty}.png`, x: tx * T - left, y: ty * T - top });
      }
    }
  }
  const p = toPx(lat, lng, z);

  function down(e: React.PointerEvent) {
    if (still) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) };
      drag.current = null;
      return;
    }
    // a finger moves a little while tapping; a mouse does not
    drag.current = { x: e.clientX, y: e.clientY, cx: center.x, cy: center.y, moved: false, slop: e.pointerType === "mouse" ? 4 : 10 };
  }
  function move(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > pinch.current.d * 1.5) { zoomTo(live.current.z + 1); pinch.current.d = d; }
      else if (d < pinch.current.d / 1.5) { zoomTo(live.current.z - 1); pinch.current.d = d; }
      return;
    }
    const dr = drag.current;
    if (!dr) return;
    const dx = e.clientX - dr.x, dy = e.clientY - dr.y;
    if (Math.abs(dx) + Math.abs(dy) > dr.slop) dr.moved = true;
    if (dr.moved) setCenter({ x: dr.cx - dx, y: dr.cy - dy });
  }
  function up(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pinch.current) {
      if (pointers.current.size < 2) { pinch.current = null; tell(live.current.center, live.current.z); }
      return;
    }
    const dr = drag.current;
    drag.current = null;
    if (!dr || !box.current) return;
    if (dr.moved) {
      // from this event, not the last render: the final move may not have been drawn yet
      const c = { x: dr.cx - (e.clientX - dr.x), y: dr.cy - (e.clientY - dr.y) };
      setCenter(c);
      if (centerMode) tell(c, z);
      return;
    }
    const r = box.current.getBoundingClientRect();
    const tx = left + (e.clientX - r.left), ty = top + (e.clientY - r.top);
    if (centerMode) { const c = { x: tx, y: ty }; setCenter(c); tell(c, z); return; }
    if (!onPick) return;
    const ll = toLatLng(tx, ty, z);
    onPick(round(ll.lat), round(wrapLng(ll.lng)));
  }
  // zoom buttons keep the middle where it is, but the parent may still want to hear about it
  useEffect(() => { if (centerMode) tell(live.current.center, z); }, [z]); // eslint-disable-line react-hooks/exhaustive-deps

  const cssHeight = typeof height === "number" ? `${height}px` : height;
  return (
    <div className="relative overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200" style={{ height: cssHeight }}>
      <div
        ref={box}
        data-map=""
        className={`absolute inset-0 select-none ${still ? "" : "touch-none"} ${still ? "cursor-default" : onPick && !centerMode ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={(e) => { pointers.current.delete(e.pointerId); drag.current = null; pinch.current = null; }}
      >
        {tiles.map((t) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={t.key} src={t.src} alt="" draggable={false} className="pointer-events-none absolute size-64 max-w-none" style={{ left: t.x, top: t.y, width: T, height: T }} />
        ))}
        {centerMode ? (
          <>
            <span aria-hidden className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/30" style={{ left: w / 2, top: h / 2 }} />
            <PinSvg style={{ left: w / 2 - 15, top: h / 2 - 38 }} />
          </>
        ) : pin ? (
          <PinSvg style={{ left: p.x - left - 15, top: p.y - top - 38 }} />
        ) : null}
      </div>
      {still ? null : (
        <div className="absolute right-2 top-2 flex flex-col overflow-hidden rounded-lg bg-white shadow ring-1 ring-slate-200">
          <button type="button" aria-label="ซูมเข้า" onClick={() => zoomTo(z + 1)} className="grid size-9 place-items-center text-slate-600 hover:bg-slate-50"><Plus size={17} /></button>
          <button type="button" aria-label="ซูมออก" onClick={() => zoomTo(z - 1)} className="grid size-9 place-items-center border-t border-slate-200 text-slate-600 hover:bg-slate-50"><Minus size={17} /></button>
        </div>
      )}
      {caption ? <span className="absolute bottom-6 right-2 rounded-md bg-white/95 px-2 py-1 text-[11px] text-slate-600 shadow-sm">{caption}</span> : null}
      <span className="absolute bottom-0 right-0 bg-white/80 px-1 text-[9px] text-slate-500">© OpenStreetMap</span>
    </div>
  );
}
