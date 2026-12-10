/**
 * Genex Performance Portal - Google Apps Script backend (Code.gs)
 *
 * Shared storage for: callbacks (cb), observations (ob), roster_requirements (ro), adjustments (adj)
 * Deploy as: Web App -> Execute as: Me -> Who has access: Anyone
 * Then copy the /exec URL into the portal Settings.
 *
 * Script Properties:
 *   ADMIN_KEY = your secret admin key (required for list-all/delete/admin actions)
 *
 * POST body: JSON text/plain (no CORS preflight)
 * Actions: add, list, del
 */
const SHEETS = {
  cb: { name: 'callbacks', headers: ['id','createdAt','type','agentEid','agentName','tlId','tlName','customerNumber','customerName','issue','due','supervisor','notes','status'] },
  ob: { name: 'observations', headers: ['id','createdAt','updatedAt','obsType','agentEid','agentName','tlId','tlName','itemKey','itemLabel','text'] },
  ro: { name: 'roster_requirements', headers: ['id','createdAt','forDate','agentEid','agentName','tlId','tlName','shift','status'] },
  adj:{ name: 'adjustments', headers: ['id','createdAt','forDate','agentEid','agentName','tlId','tlName','adjustmentType','shift','punchIn','loginTime','punchOut','logoutTime','minutes','fromTo','supervisor'] }
};

const MAX_TEXT = 1500;
const LIST_LIMIT_DEFAULT = 200;
const LIST_LIMIT_MAX = 1000;

function doGet(e) {
  return jsonOut({ ok: true, service: 'genex-performance-portal-backend', time: new Date().toISOString() });
}

function doPost(e) {
  try {
    const body = parseBody_(e);
    const action = String(body.action || '').toLowerCase();
    const kind = String(body.kind || '').toLowerCase();
    if (!SHEETS[kind]) return jsonOut({ ok: false, error: 'Unknown kind. Use cb, ob, ro, or adj. Deploy the latest Code.gs version.' });
    if (action === 'add') return jsonOut(addRow_(kind, body));
    if (action === 'list') return jsonOut(listRows_(kind, body));
    if (action === 'del') return jsonOut(deleteRow_(kind, body));
    return jsonOut({ ok: false, error: 'Unknown action. Use add, list, or del.' });
  } catch (err) {
    return jsonOut({ ok: false, error: 'Server error: ' + String(err && err.message ? err.message : err) });
  }
}

function parseBody_(e) {
  const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '';
  if (!raw) return {};
  try { return JSON.parse(raw); } catch (err) { throw new Error('Bad JSON body.'); }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function getSheet_(kind) {
  const def = SHEETS[kind];
  const ss = ss_();
  let sh = ss.getSheetByName(def.name);
  if (!sh) {
    sh = ss.insertSheet(def.name);
    sh.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
    sh.setFrozenRows(1);
  } else {
    // ensure headers exist
    const first = sh.getRange(1, 1, 1, def.headers.length).getValues()[0];
    let needs = false;
    for (let i=0;i<def.headers.length;i++) { if (String(first[i]||'') !== def.headers[i]) { needs = true; break; } }
    if (needs && sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
    }
  }
  return sh;
}

function clean_(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (s.length > MAX_TEXT) s = s.slice(0, MAX_TEXT);
  // prevent formula injection
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function adminKey_() {
  return String(PropertiesService.getScriptProperties().getProperty('ADMIN_KEY') || '').trim();
}
function isAdmin_(body) {
  const key = adminKey_();
  if (!key) return { ok: false, reason: 'ADMIN_KEY is not set in Script Properties.' };
  const provided = String(body.adminKey || '').trim();
  if (!provided || provided !== key) return { ok: false, reason: 'Invalid admin key.' };
  return { ok: true };
}

function validateAdd_(kind, body) {
  const b = body;
  const req = (name) => { if (!String(b[name]||'').trim()) throw new Error('Missing required field: ' + name); };
  req('agentEid');
  req('agentName');
  if (kind === 'cb') {
    req('issue'); req('type');
    const t = String(b.type||'');
    if (['24 Hours Callback','Supervisor Callback'].indexOf(t) === -1) throw new Error('Invalid callback type.');
  }
  if (kind === 'ob') {
    req('obsType'); req('text');
    const t = String(b.obsType||'');
    if (['ce','empathy','invalid','dkb'].indexOf(t) === -1) throw new Error('Invalid observation type.');
  }
  if (kind === 'ro') {
    req('forDate'); req('shift');
  }
  if (kind === 'adj') {
    req('forDate'); req('adjustmentType'); req('supervisor');
    const allowed = ['Only Login Adjustment','Only Logout Adjustment','Only Lag Adjustment','Login Adherence + Lag Adjustment','Logout Adjustment + Lag Adjustment'];
    if (allowed.indexOf(String(b.adjustmentType||'')) === -1) throw new Error('Invalid adjustment type.');
  }
}

function addRow_(kind, body) {
  validateAdd_(kind, body);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = getSheet_(kind);
    const headers = SHEETS[kind].headers;
    // roster: one per agent per forDate -> update existing
    if (kind === 'ro') {
      const data = sh.getDataRange().getValues();
      const h = indexMap_(data[0] || headers);
      for (let i = data.length - 1; i >= 1; i--) {
        const row = data[i];
        const eid = String(row[h.agentEid] || '');
        const forDate = String(row[h.forDate] || '');
        if (eid === String(body.agentEid||'') && forDate === String(body.forDate||'')) {
          // update
          const updated = headers.map(key => {
            if (key === 'id') return clean_(row[h.id] || body.id || Utilities.getUuid());
            if (key === 'createdAt') return clean_(new Date().toISOString());
            return clean_(body[key]);
          });
          sh.getRange(i+1, 1, 1, headers.length).setValues([updated]);
          return { ok: true, updated: true, id: updated[0] };
        }
      }
    }
    // observation: update if same agent+type+itemKey
    if (kind === 'ob' && body.itemKey && String(body.itemKey) !== 'manual') {
      const data = sh.getDataRange().getValues();
      const h = indexMap_(data[0] || headers);
      for (let i = data.length - 1; i >= 1; i--) {
        const row = data[i];
        if (String(row[h.agentEid]||'') === String(body.agentEid||'') && String(row[h.obsType]||'') === String(body.obsType||'') && String(row[h.itemKey]||'') === String(body.itemKey||'')) {
          const updated = headers.map(key => {
            if (key === 'id') return clean_(row[h.id] || body.id || Utilities.getUuid());
            if (key === 'createdAt') return clean_(row[h.createdAt] || new Date().toISOString());
            if (key === 'updatedAt') return clean_(new Date().toISOString());
            return clean_(body[key] !== undefined ? body[key] : row[h[key]]);
          });
          sh.getRange(i+1, 1, 1, headers.length).setValues([updated]);
          return { ok: true, updated: true, id: updated[0] };
        }
      }
    }

    const row = headers.map(key => {
      if (key === 'id') return clean_(body.id || Utilities.getUuid());
      if (key === 'createdAt') return clean_(body.createdAt || new Date().toISOString());
      if (key === 'updatedAt') return clean_(body.updatedAt || new Date().toISOString());
      return clean_(body[key]);
    });
    sh.appendRow(row);
    return { ok: true, id: row[0] };
  } finally {
    lock.releaseLock();
  }
}

function indexMap_(headerRow) {
  const m = {};
  for (let i=0;i<headerRow.length;i++) m[String(headerRow[i]||'').trim()] = i;
  return m;
}

function listRows_(kind, body) {
  // agent may list only their own rows of ob/ro/adj
  const isOwnAgentQuery = ['ob','ro','adj'].indexOf(kind) !== -1 && String(body.agentEid||'').trim();
  if (!isOwnAgentQuery) {
    const admin = isAdmin_(body);
    if (!admin.ok) return { ok: false, error: admin.reason + ' (Admin key required for this list.)' };
  } else {
    // if they pass agentEid, only return that agent's rows
    // (lightweight access rule as per spec)
  }

  const sh = getSheet_(kind);
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return { ok: true, rows: [] };
  const headers = values[0].map(h => String(h||'').trim());
  const h = indexMap_(headers);
  const limit = Math.min(Math.max(1, Number(body.limit || LIST_LIMIT_DEFAULT)), LIST_LIMIT_MAX);
  const since = String(body.since || '').trim();
  const filterEid = String(body.agentEid || '').trim();
  const filterTl = String(body.tlId || '').trim();

  let rows = [];
  for (let i = values.length - 1; i >= 1; i--) {
    const r = values[i];
    const obj = {};
    for (let c=0;c<headers.length;c++) obj[headers[c]] = r[c];
    if (filterEid && String(obj.agentEid||'') !== filterEid) continue;
    if (filterTl && String(obj.tlId||'') !== filterTl) continue;
    if (since && String(obj.createdAt||'') < since) continue;
    rows.push(obj);
    if (rows.length >= limit) break;
  }
  return { ok: true, rows: rows };
}

function deleteRow_(kind, body) {
  const admin = isAdmin_(body);
  if (!admin.ok) return { ok: false, error: admin.reason };
  const id = String(body.id || '').trim();
  if (!id) return { ok: false, error: 'Missing id.' };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = getSheet_(kind);
    const values = sh.getDataRange().getValues();
    if (values.length < 2) return { ok: false, error: 'Not found.' };
    const h = indexMap_(values[0]);
    for (let i = values.length - 1; i >= 1; i--) {
      if (String(values[i][h.id] || '') === id) {
        sh.deleteRow(i + 1);
        return { ok: true, deleted: id };
      }
    }
    return { ok: false, error: 'Not found.' };
  } finally {
    lock.releaseLock();
  }
}
