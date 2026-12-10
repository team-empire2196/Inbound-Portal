#!/usr/bin/env python3
"""
bootstrap_from_pdf.py - ONE-TIME helper to extract the KPI summary PDF into starter shards.

This is NOT the real data pipeline. The real pipeline is scripts/build_data.py (Excel -> shards).
This script exists only because the user uploaded a KPI summary PDF (not the source Excel).
It extracts what is visible in the PDF (TL/agent identity + KPI scores/rank/category) so the
UI can be developed and tested against real names/numbers from the report.

NO DATA IS INVENTED. Only values present in the PDF are emitted.
Missing fields are left null/empty.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
import pdfplumber

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "data"


def norm(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def slugify(s: str) -> str:
    s = norm(s).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or "unknown"


def parse_num(s):
    s = norm(s).replace(",", "")
    if s in ("", "NA", "N/A", "-", "--"):
        return None
    if s.endswith("%"):
        try:
            return float(s[:-1])
        except Exception:
            return None
    try:
        return float(s)
    except Exception:
        return None


def main():
    pdf_path = ROOT.parent / "uploads" / "KPI Report _Nov'26_GP Inbound.pdf"
    if not pdf_path.exists():
        # also try workspace
        pdf_path = Path("/home/user/uploads/KPI Report _Nov'26_GP Inbound.pdf")
    if not pdf_path.exists():
        raise SystemExit(f"PDF not found: {pdf_path}")

    with pdfplumber.open(str(pdf_path)) as pdf:
        # --- TL block (pages 1-7, index 0-6) ---
        # Page 1: identity
        t1 = pdf.pages[0].extract_table()
        # Page 2: qualification, self attendance, attrition
        t2 = pdf.pages[1].extract_table()
        # Page 3: monthly answered call, AWT, FCR, CSAT
        t3 = pdf.pages[2].extract_table()
        # Page 4: shrinkage, AHT, adherence
        t4 = pdf.pages[3].extract_table()
        # Page 5: DKB, CE, Quiz, Product (3 header rows)
        t5 = pdf.pages[4].extract_table()
        # Page 6: valid complaints, total scorable, total score, final score, %age, rank
        t6 = pdf.pages[5].extract_table()
        # Page 7: category
        t7 = pdf.pages[6].extract_table()

        tls = []
        tl_rows = t1[2:]  # skip 2 header rows
        for i, row in enumerate(tl_rows):
            if not row or not norm(row[0]).isdigit():
                continue
            eid = norm(row[0])
            name = norm(row[1])
            line_manager = norm(row[2])
            process = norm(row[3])
            status = norm(row[4])
            tl_id = slugify(name)

            # page 2
            r2 = t2[2 + i] if 2 + i < len(t2) else []
            qualification = norm(r2[1]) if len(r2) > 1 else ""
            self_att = norm(r2[2]) if len(r2) > 2 else ""
            active_agent_pct = norm(r2[3]) if len(r2) > 3 else ""
            active_agent_score = norm(r2[4]) if len(r2) > 4 else ""
            attrition_pct = norm(r2[5]) if len(r2) > 5 else ""
            attrition_score = norm(r2[6]) if len(r2) > 6 else ""

            # page 3
            r3 = t3[2 + i] if 2 + i < len(t3) else []
            ans_call_pct = norm(r3[0]) if len(r3) > 0 else ""
            ans_call_score = norm(r3[1]) if len(r3) > 1 else ""
            awt = norm(r3[2]) if len(r3) > 2 else ""
            awt_score = norm(r3[3]) if len(r3) > 3 else ""
            fcr_pct = norm(r3[4]) if len(r3) > 4 else ""
            fcr_score = norm(r3[5]) if len(r3) > 5 else ""
            csat_pct = norm(r3[6]) if len(r3) > 6 else ""
            csat_score = norm(r3[7]) if len(r3) > 7 else ""

            # page 4
            r4 = t4[2 + i] if 2 + i < len(t4) else []
            shrinkage_pct = norm(r4[0]) if len(r4) > 0 else ""
            shrinkage_score = norm(r4[1]) if len(r4) > 1 else ""
            aht = norm(r4[2]) if len(r4) > 2 else ""
            aht_score = norm(r4[3]) if len(r4) > 3 else ""
            adherence_pct = norm(r4[4]) if len(r4) > 4 else ""
            adherence_score = norm(r4[5]) if len(r4) > 5 else ""

            # page 5 (data starts at row 3)
            r5 = t5[3 + i] if 3 + i < len(t5) else []
            dkb = norm(r5[0]) if len(r5) > 0 else ""
            dkb_score = norm(r5[1]) if len(r5) > 1 else ""
            ce = norm(r5[2]) if len(r5) > 2 else ""
            ce_score = norm(r5[3]) if len(r5) > 3 else ""
            quiz = norm(r5[4]) if len(r5) > 4 else ""
            quiz_score = norm(r5[5]) if len(r5) > 5 else ""
            product = norm(r5[6]) if len(r5) > 6 else ""
            product_score = norm(r5[7]) if len(r5) > 7 else ""

            # page 6
            r6 = t6[2 + i] if 2 + i < len(t6) else []
            valid_complaints = norm(r6[0]) if len(r6) > 0 else ""
            valid_complaints_score = norm(r6[1]) if len(r6) > 1 else ""
            total_scorable = norm(r6[2]) if len(r6) > 2 else ""
            total_score = norm(r6[3]) if len(r6) > 3 else ""
            final_score = norm(r6[4]) if len(r6) > 4 else ""
            pct_age = norm(r6[5]) if len(r6) > 5 else ""
            rank = norm(r6[6]) if len(r6) > 6 else ""

            # page 7 - category (table structure is odd)
            # t7 has 3 tables in extraction? no, extract_table returns one. But page 7 had 3 tables.
            # Let's handle separately.
            category = ""

            tls.append({
                "id": tl_id,
                "eid": eid,
                "name": name,
                "lineManager": line_manager,
                "process": process,
                "status": status,
                "qualification": qualification,
                "kpi": {
                    "Self Attendance %": {"raw": self_att},
                    "Active Agent % (A+ to C)": {"raw": active_agent_pct, "score": active_agent_score},
                    "Attrition %": {"raw": attrition_pct, "score": attrition_score},
                    "Monthly Answered Call %": {"raw": ans_call_pct, "score": ans_call_score},
                    "AWT": {"raw": awt, "score": awt_score},
                    "FCR %": {"raw": fcr_pct, "score": fcr_score},
                    "CSAT %": {"raw": csat_pct, "score": csat_score},
                    "Shrinkage %": {"raw": shrinkage_pct, "score": shrinkage_score},
                    "AHT": {"raw": aht, "score": aht_score},
                    "Adherence %": {"raw": adherence_pct, "score": adherence_score},
                    "DKB": {"raw": dkb, "score": dkb_score},
                    "CE": {"raw": ce, "score": ce_score},
                    "Quiz %": {"raw": quiz, "score": quiz_score},
                    "Product Report %": {"raw": product, "score": product_score},
                    "Valid Complaints": {"raw": valid_complaints, "score": valid_complaints_score},
                },
                "totalScorable": parse_num(total_scorable),
                "totalScore": parse_num(total_score),
                "finalScore": parse_num(final_score),
                "finalPct": parse_num(pct_age),
                "rank": int(parse_num(rank)) if parse_num(rank) is not None else None,
                "category": category,
            })

        # Fix categories from page 7 (it has a weird layout)
        # Page 7 text shows Category list in order
        t7_all = pdf.pages[6].extract_tables()
        # find the table that has 'Category' header
        cat_values = []
        for tbl in t7_all:
            flat = [norm(c) for row in tbl for c in (row or []) if norm(c)]
            if 'Category' in flat:
                # extract values after Category
                for row in tbl:
                    for c in (row or []):
                        v = norm(c)
                        if v and v != 'Category':
                            cat_values.append(v)
        # cat_values might be in order
        if len(cat_values) == len(tls):
            for tl, cat in zip(tls, cat_values):
                tl['category'] = cat
        else:
            # try from text
            txt = pdf.pages[6].extract_text() or ''
            # look for D/B/C/A lines
            lines = [l.strip() for l in txt.split('\n') if l.strip()]
            # the category column is the last block of single letters
            cats = [l for l in lines if l in ('A','A+','B','C','D')]
            # but also there are grade legend lines; take last N
            if len(cats) >= len(tls):
                cats = cats[-len(tls):]
                for tl, cat in zip(tls, cats):
                    tl['category'] = cat

        # --- Agent blocks ---
        agents = []
        # block 1: pages 9-10 identity, and KPI pages 11-24
        # block 2: pages 25-28 identity, and KPI pages 29-60
        # We'll extract identity + the final score/rank/category/lag from the pages we can map reliably.
        # Identity pages
        def read_agent_identity(page_indexes):
            out = []
            for pi in page_indexes:
                t = pdf.pages[pi].extract_table()
                if not t:
                    continue
                for row in t:
                    if row and norm(row[0]).isdigit() and len(norm(row[0])) >= 5:
                        out.append({
                            "eid": norm(row[0]),
                            "name": norm(row[1]) if len(row) > 1 else "",
                            "genexId": norm(row[2]).lower() if len(row) > 2 else "",
                        })
            return out

        block1 = read_agent_identity([8, 9])      # pages 9,10
        block2 = read_agent_identity([24, 25, 26, 27])  # pages 25-28
        agents_raw = block1 + block2

        # For agent KPI: the PDF layout is very fragmented. We'll extract what we can reliably:
        # From the "final" pages: page 20 (block1 part2?) has score/%/rank/category-like columns.
        # This is fragile. Instead, use a simpler approach: extract text-based rows for key pages.
        # Page 20 has rows like "0.00 4.00 2.60 65.00% 34 C" (looks like score,total,final,%age,rank,cat?)
        # Let's inspect page 20 more.
        # Actually page 20 header: ['0.00 4.00 2.60 65.00% 34 C', '0.00 4.00 3.00 75.00% 19 B'] as head
        # and table rows=40 cols=6. That matches block1 second chunk (38 agents).
        # Page 17 corresponds to block1 first chunk (38 rows).
        # This is too fragile to map perfectly without seeing the full structure.
        #
        # SAFE approach: extract identity reliably, and mark KPI details as "see PDF / await Excel".
        # But we can still get TL mapping from agent pages (page 12 shows TL name per agent row).
        
        # Map agent -> TL name using pages that contain TL names (page 12 for block1 second chunk, page 11 for first? etc.)
        # Page 12 has 40 rows with TL names in col0
        def read_tl_names_from_page(pi, expected_count):
            t = pdf.pages[pi].extract_table()
            names = []
            if not t:
                return names
            for row in t:
                if not row:
                    continue
                v = norm(row[0])
                # TL names are non-numeric, non-header
                if v and not v.replace('.', '').replace('%', '').replace(':', '').isdigit() and v not in ('Parameter Score Parameter', 'Score', ''):
                    # skip header-like rows
                    if any(x in v.lower() for x in ['parameter', 'score', 'qualified']):
                        # sometimes "Qualified ..." rows include TL name as first col
                        names.append(v)
                    else:
                        names.append(v)
            return names

        # Page 11 (index 10) corresponds to block1 first chunk (36 agents, 38 rows incl headers)
        # Page 12 (index 11) corresponds to block1 second chunk (38 agents, 40 rows)
        # Page 29/30 etc for block2
        # This is messy. Let's do a simpler heuristic: look for known TL names in the row.
        known_tl_names = {t['name'] for t in tls}
        # also build lookup
        tl_name_set = set(known_tl_names)

        # For each agent, we don't have a reliable TL mapping from the PDF structure alone
        # except through the CFS tracker / the real Excel. We'll leave tlName empty here
        # and let the real build fill it. BUT the spec needs TL->Agent hierarchy.
        # We can try to map by scanning pages that show TL name + qualification.
        
        # Alternative: parse page 11/12/29/30/31/32 which have TL names in first column
        def extract_tl_per_agent(page_index):
            t = pdf.pages[page_index].extract_table()
            result = []
            if not t:
                return result
            for row in t:
                if not row:
                    continue
                v = norm(row[0])
                # skip headers
                if not v or 'parameter' in v.lower() or 'score' in v.lower() or v in ('PremiumParameter Score 66.67% Mass Parameter','PremiumPara Mass Parameter Score'):
                    continue
                # first token(s) should be a TL name
                # Heuristic: if it matches a known TL name or starts with one
                matched = None
                for tn in tl_name_set:
                    if v == tn or v.startswith(tn + ' '):
                        matched = tn
                        break
                if matched:
                    result.append(matched)
                else:
                    # might be a TL name we don't recognize; still capture
                    # but only if it looks like a name (has letters, no digits-only)
                    if re.search(r'[A-Za-z]', v) and not re.match(r'^[\d.%,\s:-]+$', v):
                        # could be "TL Name Qualified ..." or just TL name
                        # try to extract the name part before Qualified/Non-Qualified
                        m = re.match(r'(.+?)\s+(Qualified|Non-Qualified)\b', v)
                        if m:
                            result.append(norm(m.group(1)))
                        elif len(v.split()) >= 2 and len(v.split()) <= 5:
                            result.append(v)
            return result

        # Block 1 first chunk: page 11 (index 10) has 38 rows total, 2 header rows = 36 data rows
        tl_for_b1a = extract_tl_per_agent(10)
        # Block 1 second chunk: page 12 (index 11) has 40 rows
        tl_for_b1b = extract_tl_per_agent(11)
        # Block 2 chunks: pages 30,31,32 (indexes 29,30,31)
        tl_for_b2a = extract_tl_per_agent(29)
        tl_for_b2b = extract_tl_per_agent(30)
        tl_for_b2c = extract_tl_per_agent(31)

        tl_assignments = tl_for_b1a + tl_for_b1b + tl_for_b2a + tl_for_b2b + tl_for_b2c
        # If counts don't match, we'll just assign what we can
        info_msg = f"TL assignments extracted: {len(tl_assignments)}, agents: {len(agents_raw)}"
        print(info_msg)

        # Build agent objects
        # NOTE: Agent->TL mapping cannot be reliably extracted from this fragmented PDF layout.
        # The real Excel build (build_data.py) maps by EID/Genex ID and will fill this correctly.
        for idx, a in enumerate(agents_raw):
            agents.append({
                "eid": a["eid"],
                "name": a["name"],
                "genexId": a["genexId"],
                "tlName": "",
                "tlId": "",
                "process": "",
                "status": "",
                "finalScore": None,
                "finalPct": None,
                "category": "",
                "photoThumb": None,
                "photo": None,
                "kpi": {},
                "source": "pdf-bootstrap"
            })

        # --- Build output shards ---
        month = "2026-11"  # from filename Nov'26
        out_dir = OUT
        out_dir.mkdir(parents=True, exist_ok=True)

        # Build TL agent counts from assignments
        tl_agent_counts = {}
        for a in agents:
            if a['tlId']:
                tl_agent_counts[a['tlId']] = tl_agent_counts.get(a['tlId'], 0) + 1
        for t in tls:
            t['agentCount'] = tl_agent_counts.get(t['id'], 0)

        # Summary
        summary = {
            "version": 1,
            "generatedAt": "bootstrap-from-pdf",
            "month": month,
            "sourceFile": "KPI Report _Nov'26_GP Inbound.pdf",
            "sourceType": "pdf-bootstrap (NOT full Excel build)",
            "office": {
                "name": "[NAME]",
                "site": "CTG",
                "month": month,
                "agentCount": len(agents),
                "tlCount": len(tls),
                "avgFinalScore": round(sum(t['finalScore'] for t in tls if t.get('finalScore') is not None) / max(1, len([t for t in tls if t.get('finalScore') is not None])), 4),
                "avgFinalPct": round(sum(t['finalPct'] for t in tls if t.get('finalPct') is not None) / max(1, len([t for t in tls if t.get('finalPct') is not None])), 4),
                "gradeDistribution": {},
            },
            "teamLeaders": [{
                "id": t["id"], "name": t["name"], "lineManager": t["lineManager"],
                "process": t["process"], "status": t["status"],
                "agentCount": t.get("agentCount", 0),
                "avgFinalScore": t.get("finalScore"),  # TL's own score from PDF
                "avgFinalPct": t.get("finalPct"),
                "rank": t.get("rank"),
                "category": t.get("category"),
            } for t in tls],
            "agents": [{
                "eid": a["eid"], "name": a["name"], "genexId": a["genexId"],
                "tlId": a["tlId"], "tlName": a["tlName"],
                "process": a["process"], "status": a["status"],
                "finalScore": a["finalScore"], "finalPct": a["finalPct"],
                "category": a["category"], "photoThumb": None,
            } for a in agents],
            "kpiCatalog": [
                {"key": "selfAttendance", "label": "Self Attendance %"},
                {"key": "activeAgent", "label": "Active Agent % (A+ to C)"},
                {"key": "attrition", "label": "Attrition %"},
                {"key": "answeredCall", "label": "Monthly Answered Call %"},
                {"key": "awt", "label": "AWT"},
                {"key": "fcr", "label": "FCR %"},
                {"key": "csat", "label": "CSAT %"},
                {"key": "shrinkage", "label": "Shrinkage %"},
                {"key": "aht", "label": "AHT"},
                {"key": "adherence", "label": "Adherence %"},
                {"key": "dkb", "label": "DKB"},
                {"key": "ce", "label": "CE"},
                {"key": "quiz", "label": "Quiz %"},
                {"key": "productReport", "label": "Product Report %"},
                {"key": "validComplaints", "label": "Valid Complaints"},
            ],
            "notes": [
                "BOOTSTRAP ONLY: extracted from KPI Report _Nov'26_GP Inbound.pdf.",
                "TL-level KPI scores are extracted from the PDF. Agent-level KPI details and agent->TL mapping are NOT reliably extractable from this fragmented PDF layout.",
                "Raw sheets (attendance/DKB/quality/escalation/salary/AHT/CFS/lag/overbreak/punch) are NOT available from this PDF.",
                "Provide the source Excel workbook(s) + password to build the full portal data via scripts/build_data.py."
            ],
        }

        # grade distribution (TL-level categories only; agent categories unavailable from this PDF)
        for t in tls:
            g = t.get('category') or 'Unknown'
            summary['office']['gradeDistribution'][g] = summary['office']['gradeDistribution'].get(g, 0) + 1
        summary['office']['gradeDistributionNote'] = 'TL-level categories only (agent categories not extractable from this PDF layout).'

        (out_dir / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
        print(f"Wrote summary.json ({len(agents)} agents, {len(tls)} TLs)")

        # TL shards
        tl_dir = out_dir / 'tl'
        tl_dir.mkdir(parents=True, exist_ok=True)
        for t in tls:
            members = [a for a in agents if a['tlId'] == t['id']]
            shard = {
                "version": 1,
                "tlId": t['id'],
                "tlName": t['name'],
                "lineManager": t['lineManager'],
                "process": t['process'],
                "month": month,
                "sourceType": "pdf-bootstrap",
                "tlKpi": t['kpi'],
                "totalScore": t['totalScore'],
                "finalScore": t['finalScore'],
                "finalPct": t['finalPct'],
                "rank": t['rank'],
                "category": t['category'],
                "agentCount": len(members),
                "agents": members,
            }
            (tl_dir / f"{t['id']}.json").write_text(json.dumps(shard, ensure_ascii=False, indent=2), encoding='utf-8')
        print(f"Wrote {len(tls)} TL shards")

        # Agent shards (minimal)
        agent_dir = out_dir / 'agent'
        agent_dir.mkdir(parents=True, exist_ok=True)
        for a in agents:
            shard = {
                "version": 1,
                "eid": a['eid'],
                "name": a['name'],
                "genexId": a['genexId'],
                "tlId": a['tlId'],
                "tlName": a['tlName'],
                "month": month,
                "sourceType": "pdf-bootstrap",
                "finalScore": a['finalScore'],
                "finalPct": a['finalPct'],
                "category": a['category'],
                "kpi": a['kpi'],
                "attendance": [], "dkb": [], "lag": [], "overbreak": [],
                "cfs": [], "aht": [], "qualityCalls": [], "escalations": [],
                "serviceComplaints": [], "salary": {}, "punch": [],
                "note": "Detail data requires the source Excel workbook."
            }
            (agent_dir / f"{a['eid']}.json").write_text(json.dumps(shard, ensure_ascii=False, indent=2), encoding='utf-8')
        print(f"Wrote {len(agents)} agent shards")

        # Verification/report
        report = {
            "source": str(pdf_path.name),
            "month": month,
            "tlCount": len(tls),
            "agentCount": len(agents),
            "tlNames": [t['name'] for t in tls],
            "lineManagers": sorted(set(t['lineManager'] for t in tls)),
            "mappedAgents": sum(1 for a in agents if a['tlId']),
            "unmappedAgents": sum(1 for a in agents if not a['tlId']),
            "note": "Bootstrap from PDF summary only. Full build requires Excel."
        }
        (out_dir / 'verification_report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
        print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
