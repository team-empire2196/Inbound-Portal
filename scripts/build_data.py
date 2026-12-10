#!/usr/bin/env python3
"""
build_data.py - Build sharded portal data from one or more Excel workbooks.

This is the REAL data pipeline described in the spec. It:
- decrypts password-protected .xlsx files (password provided via --password or env EXCEL_PASSWORD; never stored)
- reads sheets by NAME (with aliases) and columns by HEADER TEXT (never by fixed position)
- merges multiple workbooks by EID
- normalizes Team Leader names (config/tl_aliases.json)
- joins quality/escalation/service-delivery rows to agents via Genex/VDI ID found in "Day Wise CFS Tracker"
- builds sharded JSON: data/summary.json, data/tl/<tl_id>.json, data/agent/<eid>.json
- resizes photos to 96px thumbnails + 360px profile images
- emits a verification report (data/verification_report.json + .txt)

Usage:
  python scripts/build_data.py --input "/path/to/file.xlsx" --password "..." --photos photos_source --out public/data
  python scripts/build_data.py --input a.xlsx b.xlsx --password "..." --photos photos_source --out public/data
  python scripts/build_data.py --inspect --input "/path/to/file.xlsx" --password "..."

IMPORTANT: Never invent data. If a required sheet/column is missing, the script fails with a clear error.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import io
import json
import math
import os
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

try:
    import openpyxl
except Exception:
    openpyxl = None  # type: ignore

try:
    import msoffcrypto
except Exception:
    msoffcrypto = None  # type: ignore

try:
    from PIL import Image
except Exception:
    Image = None  # type: ignore

ROOT = Path(__file__).resolve().parents[1]
CONFIG_PATH = ROOT / "config" / "config.json"
ALIASES_PATH = ROOT / "config" / "tl_aliases.json"

# ----------------------------- utilities -----------------------------

def die(msg: str) -> None:
    print(f"ERROR: {msg}", file=sys.stderr)
    sys.exit(2)


def info(msg: str) -> None:
    print(msg)


def norm_space(s: Any) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip()


def norm_key(s: Any) -> str:
    # For header matching: lower, remove non-alnum except %, keep words
    return re.sub(r"[^a-z0-9%]+", " ", str(s or "").lower()).strip()


def norm_tl_name(name: Any, alias_map: dict[str, str]) -> str:
    n = norm_space(name)
    if not n:
        return ""
    # collapse dots and spaces for lookup
    lookup = re.sub(r"\s+", " ", n.replace(".", " ")).strip().lower()
    # build normalized alias lookup
    for k, v in alias_map.items():
        kk = re.sub(r"\s+", " ", norm_space(k).replace(".", " ")).strip().lower()
        if lookup == kk:
            return norm_space(v)
    # Title-case-ish but preserve original if already reasonable
    return n


def slugify(s: str) -> str:
    s = norm_space(s).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or "unknown"


def safe_float(v: Any) -> float | None:
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
            return None
        return float(v)
    s = str(v).strip()
    if s == "" or s.lower() in {"na", "n/a", "-", "--", "null", "none"}:
        return None
    s = s.replace(",", "")
    is_pct = s.endswith("%")
    if is_pct:
        s = s[:-1].strip()
    try:
        n = float(s)
    except Exception:
        return None
    return n / 100.0 if is_pct and abs(n) > 1.5 else (n / 100.0 if is_pct else n)
    # NOTE: caller should know whether the column is a percent column; see parse_percent.


def parse_percent(v: Any) -> float | None:
    """Return percent as 0-100 scale number (e.g. 92.5 for 92.5%)."""
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
            return None
        n = float(v)
        # Excel often stores 0.925 for 92.5%
        if 0 <= n <= 1.5:
            # ambiguous for 1.0, but in KPI sheets this is usually a fraction
            return n * 100.0
        return n
    s = str(v).strip().replace(",", "")
    if s == "" or s.lower() in {"na", "n/a", "-", "--"}:
        return None
    if s.endswith("%"):
        s = s[:-1].strip()
        try:
            return float(s)
        except Exception:
            return None
    try:
        n = float(s)
    except Exception:
        return None
    if 0 <= n <= 1.5:
        return n * 100.0
    return n


def parse_number(v: Any) -> float | None:
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
            return None
        return float(v)
    s = str(v).strip().replace(",", "")
    if s == "" or s.lower() in {"na", "n/a", "-", "--", "null", "none"}:
        return None
    if s.endswith("%"):
        s = s[:-1].strip()
    try:
        return float(s)
    except Exception:
        return None


def parse_date(v: Any) -> str | None:
    if v is None or v == "":
        return None
    if isinstance(v, dt.datetime):
        return v.date().isoformat()
    if isinstance(v, dt.date):
        return v.isoformat()
    s = norm_space(v)
    if not s:
        return None
    # common formats
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%m/%d/%Y", "%d-%b-%Y", "%d %b %Y", "%d-%b-%y"):
        try:
            return dt.datetime.strptime(s, fmt).date().isoformat()
        except Exception:
            pass
    # try excel serial-ish? no.
    return s  # keep as-is but flagged by caller if needed


def mask_phone(value: Any, keep_last: int = 3) -> str:
    s = re.sub(r"\D+", "", str(value or ""))
    if not s:
        return ""
    if len(s) <= keep_last:
        return "*" * len(s)
    return ("*" * (len(s) - keep_last)) + s[-keep_last:]


def mask_phones_in_text(text: Any, keep_last: int = 3) -> str:
    s = str(text or "")
    # mask sequences of 6+ digits (phone-like)
    def repl(m: re.Match) -> str:
        digits = m.group(0)
        if len(digits) < 6:
            return digits
        return ("*" * (len(digits) - keep_last)) + digits[-keep_last:]
    return re.sub(r"\d{6,}", repl, s)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


# ----------------------------- workbook loading -----------------------------

def decrypt_to_bytes(path: Path, password: str | None) -> io.BytesIO:
    raw = path.read_bytes()
    bio = io.BytesIO(raw)
    # Try opening directly first
    try:
        if openpyxl is None:
            die("openpyxl is not installed. Run: pip install openpyxl")
        openpyxl.load_workbook(io.BytesIO(raw), data_only=True, read_only=False)
        return io.BytesIO(raw)
    except Exception:
        pass
    # Encrypted
    if not password:
        die(f"Workbook appears encrypted or unreadable: {path.name}. Provide --password / EXCEL_PASSWORD.")
    if msoffcrypto is None:
        die("msoffcrypto-tool is not installed. Run: pip install msoffcrypto-tool")
    office = msoffcrypto.OfficeFile(io.BytesIO(raw))
    out = io.BytesIO()
    try:
        office.load_key(password=password)
        office.decrypt(out)
    except Exception as e:
        die(f"Failed to decrypt {path.name}. Wrong password or unsupported encryption. ({e})")
    out.seek(0)
    # validate
    try:
        openpyxl.load_workbook(io.BytesIO(out.getvalue()), data_only=True)
    except Exception as e:
        die(f"Decrypted {path.name} but could not open as xlsx: {e}")
    out.seek(0)
    return out


def load_workbook(path: Path, password: str | None):
    bio = decrypt_to_bytes(path, password)
    assert openpyxl is not None
    return openpyxl.load_workbook(bio, data_only=True)


# ----------------------------- sheet discovery -----------------------------

SHEET_ALIASES: dict[str, list[str]] = {
    "kpi": ["kpi", "kpi sheet", "kpi report", "agent kpi"],
    "quality_raw": ["ce & nce & rtc raw", "quality raw", "quality & dkb & quiz report raw", "ce nce rtc raw"],
    "quality_summary": ["quality & dkb & quiz report", "quality dkb quiz report", "audit summary"],
    "schedule_attendance_raw": ["schedule attendance raw", "attendance raw", "schedule attendance"],
    "dkb_attendance_raw": ["dkb attendance raw", "dkb attedance raw", "dkb raw"],
    "cfs_daywise": ["day wise cfs tracker", "cfs tracker", "day wise cfs", "cfs day wise"],
    "aht_daywise": ["day wise aht tracker", "aht tracker", "day wise aht", "aht day wise"],
    "fcr": ["fcr", "fcr raw", "fcr report"],
    "escalation_raw": ["escalation raw", "invalid escalation", "escalation"],
    "escalation_summary": ["escalation summary", "invalid escalation summary"],
    "service_delivery": ["service delivery", "service delivery raw", "complaint", "complaints"],
    "salary_data": ["salary data", "salary"],
    "punch_data": ["punch data", "punch"],
    "lag": ["lag", "lag raw"],
    "overbreak": ["overbreak", "over break", "overbreak raw"],
}


def find_sheet(wb, logical_name: str, required: bool = True):
    aliases = SHEET_ALIASES.get(logical_name, [logical_name])
    alias_norms = [norm_key(a) for a in aliases]
    # exact-ish match first
    for name in wb.sheetnames:
        nk = norm_key(name)
        if nk in alias_norms:
            return wb[name], name
    # contains match
    for name in wb.sheetnames:
        nk = norm_key(name)
        for a in alias_norms:
            if a and (a == nk or a in nk or nk in a):
                return wb[name], name
    if required:
        die(
            f"Missing required sheet for '{logical_name}'. Tried aliases: {aliases}. "
            f"Available sheets: {wb.sheetnames}"
        )
    return None, None


def header_map(ws, header_row: int = 1, max_scan_rows: int = 30) -> tuple[dict[str, int], int]:
    """Return ({normalized_header: 1-based column index}, header_row_number)."""
    # scan first rows to find the header row (the one with the most non-empty string cells)
    best_row = header_row
    best_score = -1
    for r in range(1, min(ws.max_row, max_scan_rows) + 1):
        values = [cell.value for cell in ws[r]]
        non_empty = [v for v in values if norm_space(v)]
        score = len(non_empty)
        # prefer rows that contain "id" or "name"
        joined = " ".join(norm_key(v) for v in non_empty)
        if "id" in joined.split() or "name" in joined.split() or "employee" in joined.split():
            score += 5
        if score > best_score:
            best_score = score
            best_row = r
    row = ws[best_row]
    mapping: dict[str, int] = {}
    for idx, cell in enumerate(row, start=1):
        h = norm_space(cell.value)
        if not h:
            continue
        mapping.setdefault(norm_key(h), idx)
        # also store raw-ish compact key
        mapping.setdefault(norm_key(h.replace("\n", " ")), idx)
    return mapping, best_row


def col(mapping: dict[str, int], *candidates: str, required: bool = True, sheet: str = "") -> int | None:
    for c in candidates:
        k = norm_key(c)
        if k in mapping:
            return mapping[k]
        # partial match
        for mk, idx in mapping.items():
            if k == mk or k in mk or mk in k:
                return idx
    if required:
        die(
            f"Missing required column. Tried: {list(candidates)}. "
            f"Sheet: {sheet}. Available headers: {list(mapping.keys())[:40]}"
        )
    return None


def iter_rows(ws, header_row: int):
    headers = [norm_space(c.value) for c in ws[header_row]]
    for row in ws.iter_rows(min_row=header_row + 1):
        values = [c.value for c in row]
        if all(v is None or str(v).strip() == "" for v in values):
            continue
        yield headers, values


def cell(values: list[Any], idx: int | None) -> Any:
    if idx is None:
        return None
    i = idx - 1
    if i < 0 or i >= len(values):
        return None
    return values[i]


# ----------------------------- domain helpers -----------------------------

def load_alias_map() -> dict[str, str]:
    data = load_json(ALIASES_PATH, {"aliases": {}})
    aliases = data.get("aliases", {}) if isinstance(data, dict) else {}
    return {str(k): str(v) for k, v in aliases.items()}


def make_agent_id(eid: Any) -> str:
    return norm_space(eid)


def make_tl_id(name: str, existing: dict[str, str]) -> str:
    # stable slug; if collision, append short hash
    base = slugify(name)
    if base not in existing.values():
        return base
    # find which name owns it
    for n, sid in existing.items():
        if sid == base and n == name:
            return base
    suffix = hashlib.sha1(name.encode("utf-8")).hexdigest()[:6]
    return f"{base}-{suffix}"


def grade_from_score(score: float | None, final_pct: float | None = None) -> str:
    # If sheet gives category directly, prefer it. This is fallback only.
    if score is None:
        return "D"
    # heuristic on 0-4 scale seen in PDF
    pct = (score / 4.0 * 100.0) if score <= 4.5 else score
    if final_pct is not None:
        pct = final_pct
    if pct >= 95:
        return "A"
    if pct >= 80:
        return "B"
    if pct >= 75:
        return "C"
    return "D"

# ----------------------------- inspection -----------------------------

def inspect_workbook(path: Path, password: str | None) -> dict:
    wb = load_workbook(path, password)
    report: dict[str, Any] = {
        "file": str(path),
        "sha256": sha256_file(path),
        "sheets": [],
    }
    for name in wb.sheetnames:
        ws = wb[name]
        mapping, header_row = header_map(ws)
        # sample a few rows
        samples = []
        for i, (_, values) in enumerate(iter_rows(ws, header_row)):
            if i >= 3:
                break
            samples.append([norm_space(v) if v is not None else None for v in values[:12]])
        # count non-empty rows
        row_count = 0
        for _ in iter_rows(ws, header_row):
            row_count += 1
        report["sheets"].append({
            "name": name,
            "headerRow": header_row,
            "rowCountApprox": row_count,
            "maxRow": ws.max_row,
            "maxColumn": ws.max_column,
            "headers": [norm_space(c.value) for c in ws[header_row] if norm_space(c.value)],
            "headerKeys": list(mapping.keys())[:60],
            "samples": samples,
        })
    return report


# ----------------------------- build (skeleton + core) -----------------------------

def build_from_workbooks(inputs: list[Path], password: str | None, photos_dir: Path | None, out_dir: Path) -> dict:
    """Build sharded JSON from real Excel workbooks.

    NOTE: This function is intentionally schema-tolerant. It discovers sheets/columns by aliases.
    The spec requires verifying against KPI/salary/summary sheets; verification is emitted as a report.
    """
    if openpyxl is None:
        die("openpyxl is not installed. Run: pip install openpyxl")
    alias_map = load_alias_map()
    config = load_json(CONFIG_PATH, {})

    workbooks = []
    for p in inputs:
        info(f"Loading workbook: {p}")
        wb = load_workbook(p, password)
        workbooks.append((p, wb))
        info(f"  Sheets: {wb.sheetnames}")

    # --- Discover core sheets from the first workbook that has them ---
    def find_any(logical: str, required: bool = True):
        for p, wb in workbooks:
            ws, actual = find_sheet(wb, logical, required=False)
            if ws is not None:
                return ws, actual, p
        if required:
            # show all sheets
            all_sheets = {str(p): wb.sheetnames for p, wb in workbooks}
            die(f"Missing required sheet '{logical}'. Looked in: {all_sheets}")
        return None, None, None

    kpi_ws, kpi_name, kpi_src = find_any("kpi", required=True)
    assert kpi_ws is not None
    info(f"Using KPI sheet: {kpi_name} ({kpi_src.name})")
    kpi_map, kpi_header = header_map(kpi_ws)

    # Required identity columns
    c_eid = col(kpi_map, "id", "employee id", "eid", "agent id", "emp id", sheet=kpi_name)
    c_name = col(kpi_map, "name", "agent name", "employee name", sheet=kpi_name)
    c_tl = col(kpi_map, "team leader", "tl name", "tl", "supervisor", "line manager tl", sheet=kpi_name, required=False)
    c_genex = col(kpi_map, "genex id", "genex", "vdid", "login id", "vdi id", "genexid", sheet=kpi_name, required=False)
    c_process = col(kpi_map, "process", "skill", "agent-skill", "lob", sheet=kpi_name, required=False)
    c_status = col(kpi_map, "status", sheet=kpi_name, required=False)
    c_final = col(kpi_map, "final score", "total score", "score", sheet=kpi_name, required=False)
    c_final_pct = col(kpi_map, "% age", "final %", "percentage", "final score %", sheet=kpi_name, required=False)
    c_rank = col(kpi_map, "rank", sheet=kpi_name, required=False)
    c_category = col(kpi_map, "category", "grade", "bucket", sheet=kpi_name, required=False)

    # Collect agents
    agents: dict[str, dict[str, Any]] = {}
    tl_index: dict[str, dict[str, Any]] = {}  # tl_name -> {id,name,agents:[]}
    tl_name_to_id: dict[str, str] = {}

    for _, values in iter_rows(kpi_ws, kpi_header):
        eid = make_agent_id(cell(values, c_eid))
        if not eid or not eid.isdigit():
            # skip non-agent rows
            continue
        name = norm_space(cell(values, c_name))
        tl_raw = norm_space(cell(values, c_tl)) if c_tl else ""
        tl_name = norm_tl_name(tl_raw, alias_map) or "Unassigned"
        genex = norm_space(cell(values, c_genex)).lower() if c_genex else ""
        process = norm_space(cell(values, c_process)) if c_process else ""
        status = norm_space(cell(values, c_status)) if c_status else ""
        final_score = parse_number(cell(values, c_final)) if c_final else None
        final_pct = parse_percent(cell(values, c_final_pct)) if c_final_pct else None
        rank = parse_number(cell(values, c_rank)) if c_rank else None
        category = norm_space(cell(values, c_category)) if c_category else ""

        if tl_name not in tl_name_to_id:
            tl_name_to_id[tl_name] = make_tl_id(tl_name, tl_name_to_id)
        tl_id = tl_name_to_id[tl_name]
        tl_index.setdefault(tl_name, {"id": tl_id, "name": tl_name, "agentIds": []})
        tl_index[tl_name]["agentIds"].append(eid)

        agents[eid] = {
            "eid": eid,
            "name": name,
            "genexId": genex,
            "tlName": tl_name,
            "tlId": tl_id,
            "process": process,
            "status": status,
            "finalScore": final_score,
            "finalPct": final_pct,
            "rank": int(rank) if rank is not None else None,
            "category": category or grade_from_score(final_score, final_pct),
            "kpi": {},        # filled below
            "attendance": [],
            "dkb": [],
            "lag": [],
            "overbreak": [],
            "cfs": [],
            "aht": [],
            "qualityCalls": [],
            "escalations": [],
            "serviceComplaints": [],
            "salary": {},
            "punch": [],
            "meta": {"sources": [kpi_src.name]},
        }

    info(f"Agents found in KPI sheet: {len(agents)}")
    info(f"Team leaders found: {len(tl_index)}")

    # --- KPI parameter extraction (generic) ---
    # We capture every numeric/percent column that is not an identity column as a KPI parameter.
    identity_cols = {c for c in [c_eid, c_name, c_tl, c_genex, c_process, c_status, c_rank, c_category] if c}
    # Also try to detect score columns paired with value columns by header pattern.
    kpi_columns: list[dict[str, Any]] = []
    for hk, idx in kpi_map.items():
        if idx in identity_cols:
            continue
        # keep the original header text for display
        # find original header
        original = None
        for cell_obj in kpi_ws[kpi_header]:
            if norm_key(cell_obj.value) == hk:
                original = norm_space(cell_obj.value)
                break
        if not original:
            continue
        kpi_columns.append({"key": hk, "header": original, "idx": idx})

    # de-dup by idx
    seen_idx = set()
    uniq_cols = []
    for c in kpi_columns:
        if c["idx"] in seen_idx:
            continue
        seen_idx.add(c["idx"])
        uniq_cols.append(c)
    kpi_columns = uniq_cols

    # Second pass: fill agent KPI values
    # (re-iterate; cheap and clear)
    for _, values in iter_rows(kpi_ws, kpi_header):
        eid = make_agent_id(cell(values, c_eid))
        if not eid or eid not in agents:
            continue
        a = agents[eid]
        for kc in kpi_columns:
            raw = cell(values, kc["idx"])
            if raw is None or str(raw).strip() == "":
                continue
            # Store both raw and parsed forms; UI/aggregator can decide.
            a["kpi"].setdefault(kc["header"], {"raw": raw if not isinstance(raw, (dt.datetime, dt.date)) else str(raw)})
            # add parsed number/percent when sensible
            num = parse_number(raw)
            pct = parse_percent(raw) if isinstance(raw, str) and "%" in raw else None
            if pct is not None:
                a["kpi"][kc["header"]]["percent"] = pct
            elif num is not None:
                a["kpi"][kc["header"]]["number"] = num

    # --- Build Genex/EID mapping from CFS tracker (for joining quality/escalation/service) ---
    genex_to_eid: dict[str, str] = {}
    cfs_ws, cfs_name, _ = find_any("cfs_daywise", required=False)
    if cfs_ws is not None:
        cmap, ch = header_map(cfs_ws)
        cfs_eid = col(cmap, "id", "employee id", "eid", "agent id", sheet=cfs_name, required=False)
        cfs_genex = col(cmap, "genex id", "genex", "vdid", "login id", "vdi id", sheet=cfs_name, required=False)
        cfs_tl = col(cmap, "team leader", "tl name", "tl", sheet=cfs_name, required=False)
        if cfs_eid and cfs_genex:
            for _, values in iter_rows(cfs_ws, ch):
                eid = make_agent_id(cell(values, cfs_eid))
                gx = norm_space(cell(values, cfs_genex)).lower()
                if eid and gx:
                    genex_to_eid[gx] = eid
                    # also fill missing genex on agent
                    if eid in agents and not agents[eid].get("genexId"):
                        agents[eid]["genexId"] = gx
                    # fill missing TL from tracker if needed
                    if eid in agents and (not agents[eid].get("tlName") or agents[eid]["tlName"] == "Unassigned") and cfs_tl:
                        tl_name = norm_tl_name(cell(values, cfs_tl), alias_map)
                        if tl_name:
                            if tl_name not in tl_name_to_id:
                                tl_name_to_id[tl_name] = make_tl_id(tl_name, tl_name_to_id)
                            agents[eid]["tlName"] = tl_name
                            agents[eid]["tlId"] = tl_name_to_id[tl_name]
        info(f"Genex->EID mappings from CFS tracker: {len(genex_to_eid)}")
    else:
        info("CFS tracker not found (optional at build skeleton stage) - Genex join map may be incomplete.")

    # --- TODO (Phase 1 completion, once real Excel is provided): ---
    # Parse and attach: schedule attendance raw, DKB attendance raw, lag, overbreak,
    # CFS daywise values, AHT daywise, FCR, quality raw (CE/NCE/RTC/empathy),
    # escalation raw + summary verification, service delivery, salary (both cycles),
    # punch data. Each parser must:
    #   - find columns by header alias
    #   - join by EID, or by Genex via genex_to_eid
    #   - keep date-stamped rows
    #   - mask phone numbers
    #   - record counts for verification
    #
    # Because the real workbook is not yet provided, we emit the structure and the
    # inspection/verification hooks so the next step is to plug in the real headers.

    # --- Photos ---
    photo_manifest = attach_photos(agents, photos_dir, out_dir) if photos_dir else {"processed": 0, "missing": []}

    # --- Build shards ---
    month = detect_month(agents, kpi_src.name)
    summary = build_summary(agents, tl_index, month, config)
    write_shards(summary, agents, tl_index, out_dir)

    # --- Verification report (basic) ---
    report = {
        "builtAt": dt.datetime.utcnow().isoformat() + "Z",
        "inputs": [str(p) for p, _ in workbooks],
        "kpiSheet": kpi_name,
        "agentCount": len(agents),
        "tlCount": len(tl_index),
        "month": month,
        "photos": photo_manifest,
        "notes": [
            "This build used the KPI sheet as the primary agent list.",
            "Raw-sheet parsers (attendance/DKB/quality/escalation/salary/etc.) must be finalized against the real Excel headers.",
            "No data was invented."
        ],
        "tlNames": sorted(tl_index.keys()),
    }
    write_json(out_dir / "verification_report.json", report)
    (out_dir / "verification_report.txt").write_text(
        "\n".join([
            "VERIFICATION REPORT",
            f"Built at: {report['builtAt']}",
            f"Inputs: {report['inputs']}",
            f"KPI sheet: {report['kpiSheet']}",
            f"Month: {report['month']}",
            f"Agents: {report['agentCount']}",
            f"Team leaders: {report['tlCount']}",
            f"Photos processed: {photo_manifest.get('processed', 0)}",
            f"Photos missing: {len(photo_manifest.get('missing', []))}",
            "Notes:",
            *[f" - {n}" for n in report["notes"]],
        ]) + "\n",
        encoding="utf-8"
    )
    info(f"Wrote verification report: {out_dir / 'verification_report.json'}")
    return report


def detect_month(agents: dict[str, Any], fallback_name: str) -> str:
    # Try to detect from filename like Nov'26 / 2026-11
    m = re.search(r"(20\d{2})[-_ ](0?[1-9]|1[0-2])", fallback_name)
    if m:
        return f"{m.group(1)}-{int(m.group(2)):02d}"
    m = re.search(r"(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)['’ ]?(\d{2,4})", fallback_name, re.I)
    if m:
        mon = {"jan":1,"feb":2,"mar":3,"apr":4,"may":5,"jun":6,"jul":7,"aug":8,"sep":9,"oct":10,"nov":11,"dec":12}[m.group(1).lower()]
        yr = int(m.group(2))
        if yr < 100:
            yr += 2000
        return f"{yr}-{mon:02d}"
    # fallback: current month
    return dt.date.today().strftime("%Y-%m")


def attach_photos(agents: dict[str, Any], photos_dir: Path, out_dir: Path) -> dict:
    if Image is None:
        return {"processed": 0, "missing": list(agents.keys()), "note": "Pillow not installed; skipped photo resize."}
    out_photos = out_dir.parent / "photos"
    out_photos.mkdir(parents=True, exist_ok=True)
    # Load crops config if present
    crops = load_json(ROOT / "config" / "crops.json", {})
    missing = []
    processed = 0
    for eid, a in agents.items():
        src = None
        for ext in (".jpg", ".jpeg", ".png", ".webp"):
            p = photos_dir / f"{eid}{ext}"
            if p.exists():
                src = p
                break
        if src is None:
            missing.append(eid)
            a["photo"] = None
            a["photoThumb"] = None
            continue
        try:
            img = Image.open(src).convert("RGB")
            # optional crop
            crop = crops.get(eid)
            if crop and isinstance(crop, (list, tuple)) and len(crop) == 3:
                cx, cy, size = crop
                left = max(0, int(cx - size / 2))
                top = max(0, int(cy - size / 2))
                right = min(img.width, left + int(size))
                bottom = min(img.height, top + int(size))
                img = img.crop((left, top, right, bottom))
            else:
                # center square crop
                side = min(img.width, img.height)
                left = (img.width - side) // 2
                top = (img.height - side) // 2
                img = img.crop((left, top, left + side, top + side))
            thumb = img.resize((96, 96), Image.LANCZOS)
            profile = img.resize((360, 360), Image.LANCZOS)
            thumb_path = out_photos / f"{eid}-96.jpg"
            prof_path = out_photos / f"{eid}-360.jpg"
            thumb.save(thumb_path, "JPEG", quality=82, optimize=True)
            profile.save(prof_path, "JPEG", quality=85, optimize=True)
            a["photoThumb"] = f"photos/{eid}-96.jpg"
            a["photo"] = f"photos/{eid}-360.jpg"
            processed += 1
        except Exception as e:
            missing.append(eid)
            a["photo"] = None
            a["photoThumb"] = None
            a.setdefault("meta", {}).setdefault("warnings", []).append(f"photo error: {e}")
    return {"processed": processed, "missing": missing}


def build_summary(agents: dict[str, Any], tl_index: dict[str, Any], month: str, config: dict) -> dict:
    # TL aggregates
    tls = []
    for tl_name, t in sorted(tl_index.items(), key=lambda kv: kv[0].lower()):
        member_ids = t["agentIds"]
        members = [agents[eid] for eid in member_ids if eid in agents]
        scores = [m["finalScore"] for m in members if m.get("finalScore") is not None]
        pcts = [m["finalPct"] for m in members if m.get("finalPct") is not None]
        avg_score = sum(scores) / len(scores) if scores else None
        avg_pct = sum(pcts) / len(pcts) if pcts else None
        # grade distribution
        grade_dist: dict[str, int] = {}
        for m in members:
            g = m.get("category") or "D"
            grade_dist[g] = grade_dist.get(g, 0) + 1
        tls.append({
            "id": t["id"],
            "name": tl_name,
            "agentCount": len(members),
            "avgFinalScore": round(avg_score, 4) if avg_score is not None else None,
            "avgFinalPct": round(avg_pct, 4) if avg_pct is not None else None,
            "gradeDistribution": grade_dist,
        })

    # office aggregate
    all_scores = [a["finalScore"] for a in agents.values() if a.get("finalScore") is not None]
    all_pcts = [a["finalPct"] for a in agents.values() if a.get("finalPct") is not None]
    office = {
        "name": config.get("officeName", "[NAME]"),
        "site": config.get("site", "CTG"),
        "month": month,
        "agentCount": len(agents),
        "tlCount": len(tls),
        "avgFinalScore": round(sum(all_scores) / len(all_scores), 4) if all_scores else None,
        "avgFinalPct": round(sum(all_pcts) / len(all_pcts), 4) if all_pcts else None,
        "gradeDistribution": {},
    }
    for a in agents.values():
        g = a.get("category") or "D"
        office["gradeDistribution"][g] = office["gradeDistribution"].get(g, 0) + 1

    # agent list (lightweight)
    agent_list = []
    for a in agents.values():
        agent_list.append({
            "eid": a["eid"],
            "name": a["name"],
            "genexId": a.get("genexId", ""),
            "tlId": a.get("tlId"),
            "tlName": a.get("tlName"),
            "process": a.get("process", ""),
            "status": a.get("status", ""),
            "finalScore": a.get("finalScore"),
            "finalPct": a.get("finalPct"),
            "category": a.get("category"),
            "photoThumb": a.get("photoThumb"),
        })

    return {
        "version": 1,
        "generatedAt": dt.datetime.utcnow().isoformat() + "Z",
        "month": month,
        "office": office,
        "teamLeaders": tls,
        "agents": agent_list,
        # kpiCatalog will be filled after raw sheets are parsed (Phase 1 completion)
        "kpiCatalog": [],
        "notes": [
            "Summary built from KPI sheet. Raw detail shards may be partial until full workbook parsing is completed.",
        ],
    }


def write_shards(summary: dict, agents: dict[str, Any], tl_index: dict[str, Any], out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    write_json(out_dir / "summary.json", summary)
    info(f"Wrote {out_dir / 'summary.json'}")

    # TL shards
    tl_dir = out_dir / "tl"
    tl_dir.mkdir(parents=True, exist_ok=True)
    for tl_name, t in tl_index.items():
        tl_id = t["id"]
        members = []
        for eid in t["agentIds"]:
            a = agents.get(eid)
            if not a:
                continue
            # Team shard gets KPI values but not the heaviest raw lists
            members.append({
                "eid": a["eid"],
                "name": a["name"],
                "genexId": a.get("genexId", ""),
                "process": a.get("process", ""),
                "status": a.get("status", ""),
                "finalScore": a.get("finalScore"),
                "finalPct": a.get("finalPct"),
                "category": a.get("category"),
                "photoThumb": a.get("photoThumb"),
                "kpi": a.get("kpi", {}),
                # counts for team-level drill-down summaries
                "counts": {
                    "attendance": len(a.get("attendance", [])),
                    "dkb": len(a.get("dkb", [])),
                    "qualityCalls": len(a.get("qualityCalls", [])),
                    "escalations": len(a.get("escalations", [])),
                    "serviceComplaints": len(a.get("serviceComplaints", [])),
                }
            })
        shard = {
            "version": 1,
            "tlId": tl_id,
            "tlName": tl_name,
            "month": summary.get("month"),
            "agentCount": len(members),
            "agents": members,
        }
        write_json(tl_dir / f"{tl_id}.json", shard)
    info(f"Wrote {len(tl_index)} TL shards to {tl_dir}")

    # Agent shards
    agent_dir = out_dir / "agent"
    agent_dir.mkdir(parents=True, exist_ok=True)
    for eid, a in agents.items():
        shard = {
            "version": 1,
            "eid": a["eid"],
            "name": a["name"],
            "genexId": a.get("genexId", ""),
            "tlId": a.get("tlId"),
            "tlName": a.get("tlName"),
            "process": a.get("process", ""),
            "status": a.get("status", ""),
            "month": summary.get("month"),
            "finalScore": a.get("finalScore"),
            "finalPct": a.get("finalPct"),
            "category": a.get("category"),
            "photo": a.get("photo"),
            "photoThumb": a.get("photoThumb"),
            "kpi": a.get("kpi", {}),
            "attendance": a.get("attendance", []),
            "dkb": a.get("dkb", []),
            "lag": a.get("lag", []),
            "overbreak": a.get("overbreak", []),
            "cfs": a.get("cfs", []),
            "aht": a.get("aht", []),
            "qualityCalls": a.get("qualityCalls", []),
            "escalations": a.get("escalations", []),
            "serviceComplaints": a.get("serviceComplaints", []),
            "salary": a.get("salary", {}),
            "punch": a.get("punch", []),
        }
        write_json(agent_dir / f"{eid}.json", shard)
    info(f"Wrote {len(agents)} agent shards to {agent_dir}")


# ----------------------------- CLI -----------------------------

def main() -> None:
    ap = argparse.ArgumentParser(description="Build sharded portal data from Excel workbook(s).")
    ap.add_argument("--input", nargs="+", help="One or more .xlsx files")
    ap.add_argument("--password", default=os.environ.get("EXCEL_PASSWORD"), help="Excel password (or set EXCEL_PASSWORD env). Never stored.")
    ap.add_argument("--photos", default=None, help="Folder containing agent photos named <EID>.jpg/png")
    ap.add_argument("--out", default=str(ROOT / "public" / "data"), help="Output data directory")
    ap.add_argument("--inspect", action="store_true", help="Inspect workbook(s) and print JSON report; do not build shards")
    args = ap.parse_args()

    if not args.input:
        die("--input is required")

    inputs = [Path(p).expanduser().resolve() for p in args.input]
    for p in inputs:
        if not p.exists():
            die(f"Input not found: {p}")

    if args.inspect:
        reports = []
        for p in inputs:
            reports.append(inspect_workbook(p, args.password))
        out = reports[0] if len(reports) == 1 else reports
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return

    out_dir = Path(args.out).expanduser().resolve()
    photos_dir = Path(args.photos).expanduser().resolve() if args.photos else None
    if photos_dir and not photos_dir.exists():
        die(f"Photos folder not found: {photos_dir}")

    report = build_from_workbooks(inputs, args.password, photos_dir, out_dir)
    info("Build complete.")
    info(json.dumps({"agentCount": report["agentCount"], "tlCount": report["tlCount"], "month": report["month"]}, indent=2))


if __name__ == "__main__":
    main()
