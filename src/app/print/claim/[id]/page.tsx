import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getBatch } from "@/lib/store";
import { getClaim, canSeeClaim } from "@/lib/claims";
import { buildCase } from "@/lib/claim-case";
import { CLAIM_STATUS_TH, causeLabel, outcomeLabel, maskEmail, type ClaimStatus } from "@/lib/claims-meta";
import { packTime } from "@/lib/pack-photo";
import ClaimPrintBar from "@/components/claims/ClaimPrintBar";

export const dynamic = "force-dynamic";
export const metadata = { title: "รายงานเคลม · Corta", robots: { index: false, follow: false } };

const CSS = `
  @page { size: A4; margin: 12mm 12mm 16mm; }
  html, body { background: #e5e7eb; margin: 0; }
  .sheet { width: 210mm; max-width: 100%; box-sizing: border-box; margin: 0 auto; background: #fff; padding: 12mm; color: #0f172a; font-size: 11.5px; line-height: 1.55; }
  .sheet h1 { font-size: 20px; margin: 0; }   .sheet h2 { break-after: avoid; font-size: 13.5px; margin: 16px 0 6px; padding-bottom: 3px; border-bottom: 1.5px solid #cbd5e1; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .head img { height: 26px; width: auto; }
  .grid { display: grid; grid-template-columns: 30mm 1fr 30mm 1fr; gap: 3px 10px; }
  .grid dt { color: #64748b; } .grid dd { margin: 0; word-break: break-word; }
  .note { border: 1px solid #f59e0b; background: #fffbeb; border-radius: 6px; padding: 6px 9px; margin-top: 10px; }
  .box { break-inside: avoid; border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 10px; }
  .item { break-inside: avoid; border-left: 2.5px solid #cbd5e1; padding: 0 0 8px 10px; margin: 0 0 4px 4px; }
  .item .when { color: #64748b; } .src { display: inline-block; border: 1px solid #cbd5e1; border-radius: 999px; padding: 0 7px; font-size: 10px; margin-left: 6px; }
  .item .t { font-weight: 700; } .item p { margin: 0; word-break: break-word; }
  .photos { display: grid; grid-template-columns: repeat(3, 44mm); gap: 6px; margin-top: 5px; }
  .photos figure { margin: 0; break-inside: avoid; } .photos img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border: 1px solid #cbd5e1; border-radius: 4px; display: block; }
  .photos figcaption { font-size: 9.5px; color: #475569; }
  .wrap { width: 100%; border-collapse: collapse; } .wrap td { padding: 0 2px 0 0; vertical-align: top; } tfoot { display: table-footer-group; }
  .foot { margin-top: 10px; padding-top: 6px; border-top: 1px solid #cbd5e1; color: #64748b; font-size: 10px; display: flex; justify-content: space-between; }
  .bar { width: 210mm; max-width: 100%; margin: 10px auto; display: flex; gap: 10px; align-items: center; font-size: 13px; color: #475569; }
  .bar button { background: #0f172a; color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; font-size: 14px; cursor: pointer; }
  @media print { html, body { background: #fff; } .no-print { display: none !important; } .sheet { width: auto; padding: 0; margin: 0; } }
`;

// รายงานเคลม (A4): the whole case on paper for the farm, the carrier, KYN and an insurer. Same access as the case page; anyone else
// gets "not found". It includes staff-only messages (labelled), so it is not sent to the claimant. window.print() does the PDF.
export default async function ClaimReportPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "supplier" && user.role !== "logistic" && user.role !== "kyn")) notFound();
  const claim = await getClaim((await params).id);
  if (!claim || !(await canSeeClaim(user, claim, await getBatch(claim.batchId)))) notFound();
  const v = await buildCase(claim, { maskEmail: true });
  if (!v) notFound();
  const { lot, facts, items } = v;
  const status = claim.status as ClaimStatus;
  const printedAt = packTime(new Date().toISOString());
  const replies = items.filter((i) => i.source === "ผู้แจ้งเคลม" && i.key !== "claim");
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <ClaimPrintBar />
      <main className="sheet">
        <table className="wrap"><tbody><tr><td>
        <div className="head">
          <div><h1>รายงานเคลมสินค้า</h1><div style={{ fontSize: 16, fontWeight: 700, color: "#EE2C34" }}>{claim.id}</div></div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/corta-logo.png" alt="Corta" />
        </div>

        <dl className="grid" style={{ marginTop: 10 }}>
          <dt>ล็อต</dt><dd>{lot.id}</dd><dt>สถานะ</dt><dd>{CLAIM_STATUS_TH[status]}</dd>
          <dt>สินค้า</dt><dd>{v.product}</dd><dt>แจ้งเมื่อ</dt><dd>{packTime(claim.createdAt)}</dd>
          <dt>ผู้ผลิต</dt><dd>{v.farmName}</dd><dt>ผู้ขนส่ง</dt><dd>{v.carrierName}</dd>
          <dt>สาเหตุ</dt><dd>{causeLabel(claim.cause)}</dd>
          <dt>จำนวนที่เสียหาย</dt><dd>{claim.damagedQty != null ? `${claim.damagedQty.toLocaleString("th-TH")} ${claim.damagedUnit ?? ""}` : "-"}</dd>
          <dt>ผู้แจ้ง</dt><dd style={{ gridColumn: "2 / 5" }}>{claim.claimantName}{claim.claimantPhone ? ` · โทร ${claim.claimantPhone}` : ""}{claim.claimantEmail ? ` · ${maskEmail(claim.claimantEmail)}` : ""}</dd>
        </dl>

        <p className="note">เอกสารนี้มีข้อความภายในของผู้เกี่ยวข้อง (ที่ผู้แจ้งไม่เห็น) ใช้ภายในและส่งต่อให้ไปรษณีย์ไทยหรือบริษัทประกันเท่านั้น ไม่ส่งให้ผู้แจ้ง</p>

        <h2>ก่อนหรือหลังขนส่งรับของ</h2>
        <div className="box">
          <dl className="grid" style={{ gridTemplateColumns: "34mm 1fr" }}>
            <dt>ผู้ขนส่งรับของ</dt><dd>{facts.receivedAt ? packTime(facts.receivedAt) : "ยังไม่มีบันทึกรับของ"}</dd>
            {facts.condition ? (<><dt>สภาพตอนรับ</dt><dd>{facts.condition}{facts.note ? ` · ${facts.note}` : ""}</dd></>) : null}
            <dt>แจ้งเคลมเมื่อ</dt><dd>{packTime(facts.claimAt)}</dd>
            {facts.gap ? (<><dt>ห่างกัน</dt><dd>{facts.gap}</dd></>) : null}
          </dl>
        </div>

        <h2>คำชี้แจงของผู้แจ้ง</h2>
        <div className="box">
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{claim.description || "(ไม่ได้ระบุรายละเอียด)"}</p>
          {replies.map((r) => <p key={r.key} style={{ margin: "5px 0 0", whiteSpace: "pre-wrap" }}><b>ส่งข้อมูลเพิ่ม {packTime(r.at)}:</b> {r.lines.join(" ")}</p>)}
        </div>

        <h2>ลำดับเหตุการณ์</h2>
        {items.map((it) => (
          <div key={it.key} className="item">
            <div><span className="when">{packTime(it.at)}</span><span className="src">{it.source}</span></div>
            <p className="t">{it.title}</p>
            {it.lines.filter(Boolean).map((l, i) => <p key={i}>{l}</p>)}
            {it.photos.length ? (
              <div className="photos">
                {it.photos.map((p) => (
                  <figure key={p.id}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt={p.label} />
                    <figcaption>{p.label}{p.badge === "verified" ? " · ยืนยันเวลา" : p.badge === "reused" ? " · รูปซ้ำ" : p.badge === "unverified" ? " · ไม่ยืนยันเวลา" : ""}{p.similarLots?.length ? <b style={{ color: "#b45309" }}> · รูปคล้ายกับล็อต {p.similarLots.join(", ")}</b> : null}</figcaption>
                  </figure>
                ))}
              </div>
            ) : null}
          </div>
        ))}

        <h2>ผลการเคลม</h2>
        <div className="box">
          <dl className="grid" style={{ gridTemplateColumns: "34mm 1fr" }}>
            <dt>ส่งเรื่องให้</dt><dd>{claim.sentTo || "-"}</dd>
            <dt>วันที่ส่ง</dt><dd>{claim.sentAt || "-"}</dd>
            <dt>ผล</dt><dd>{outcomeLabel(claim.outcome) || "-"}</dd>
            <dt>จำนวนเงิน</dt><dd>{claim.outcomeAmount == null ? "-" : `${claim.outcomeAmount.toLocaleString("th-TH")} บาท`}</dd>
            <dt>หมายเหตุ</dt><dd>{claim.outcomeNote || "-"}</dd>
          </dl>
        </div>

        </td></tr></tbody><tfoot><tr><td><div className="foot"><span>พิมพ์เมื่อ {printedAt}</span><span>สร้างจาก Corta</span></div></td></tr></tfoot></table>
      </main>
    </>
  );
}
