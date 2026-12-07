"use client";

import { useEffect, useState } from "react";

// Opens the browser's print dialog once every photo has loaded (like /print/labels); "บันทึกเป็น PDF" is the printer choice.
export default function ClaimPrintBar() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let off = false;
    const imgs = [...document.images];
    Promise.all(imgs.map((i) => (i.complete ? Promise.resolve() : new Promise<void>((r) => { i.onload = i.onerror = () => r(); }))))
      .then(() => { if (!off) { setReady(true); setTimeout(() => window.print(), 300); } });
    return () => { off = true; };
  }, []);
  return (
    <div className="no-print bar">
      <button type="button" onClick={() => window.print()}>{ready ? "พิมพ์ / บันทึกเป็น PDF" : "กำลังโหลดรูป…"}</button>
      <span>เลือกเครื่องพิมพ์ “บันทึกเป็น PDF” เพื่อเก็บเป็นไฟล์</span>
    </div>
  );
}
