/**
 * app.js - Genex Infosys Ltd Performance Portal (CTG & DHK)
 * Single-page app: login, welcome, hash routing, data shards, role-based views.
 */
(() => {
  'use strict';

  // -------------------- Utilities --------------------
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root=document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmtNum = (v, d=2) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) ? '--' : Number(v).toFixed(d);
  const fmtPct = (v, d=2) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) ? '--' : Number(v).toFixed(d) + '%';
  const fmtScore = (v) => (v === null || v === undefined || v === '') ? '--' : (Number(v) % 1 === 0 ? String(Number(v)) : Number(v).toFixed(2));
  const norm = (s) => String(s || '').trim().toLowerCase();
  const debounce = (fn, ms=250) => { let t; return (...a)=>{ clearTimeout(t); t=setTimeout(()=>fn(...a), ms); }; };
  const sleep = (ms) => new Promise(r=>setTimeout(r,ms));
  const todayISO = () => new Date().toISOString().slice(0,10);
  const nowLocalISO = () => {
    const d = new Date(); const pad=n=>String(n).padStart(2,'0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const addDaysISO = (iso, days) => { const d = new Date(iso+'T00:00:00'); d.setDate(d.getDate()+days); return d.toISOString().slice(0,10); };
  const fmtDateTime = (s) => {
    if (!s) return '--';
    const d = new Date(s); if (isNaN(d.getTime())) return s;
    return d.toLocaleString(undefined,{year:'numeric',month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit'});
  };
  const uid = () => 'id_' + Math.random().toString(36).slice(2,10) + Date.now().toString(36);

  function toast(msg, type='info', ms=2800) {
    const wrap = $('toastWrap'); if (!wrap) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(()=>{ el.style.opacity='0'; el.style.transform='translateY(-6px)'; setTimeout(()=>el.remove(), 250); }, ms);
  }

  async function sha256Hex(str) {
    const enc = new TextEncoder().encode(str);
    const buf = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('');
  }

  function downloadCSV(filename, rows) {
    if (!rows || !rows.length) { toast('No rows to export', 'warn'); return; }
    const headers = Object.keys(rows[0]);
    const escape = (v) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s;
    };
    const csv = [headers.join(','), ...rows.map(r => headers.map(h=>escape(r[h])).join(','))].join('\n');
    const blob = new Blob([csv], {type:'text/csv;charset=utf-8;'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(a.href);
  }

  function gradeClass(cat) {
    const c = String(cat||'').toUpperCase();
    if (c === 'A' || c === 'A+') return 'good';
    if (c === 'B') return 'warn';
    if (c === 'C' || c === 'D') return 'bad';
    return 'neutral';
  }
  function gradePill(cat) {
    const c = String(cat||'').toUpperCase() || '--';
    return `<span class="pill ${gradeClass(c)}">${esc(c)}</span>`;
  }
  function statusPill(status) {
    const s = norm(status);
    const cls = s === 'active' ? 'good' : (s === 'inactive' ? 'bad' : 'neutral');
    return `<span class="pill ${cls}">${esc(status || '--')}</span>`;
  }

  function getInitials(name) {
    const parts = String(name||'').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'G';
    if (parts.length === 1) return parts[0].slice(0,2).toUpperCase();
    return (parts[0][0] + parts[parts.length-1][0]).toUpperCase();
  }

  // -------------------- State --------------------
  const STATE = {
    config: window.APP_CONFIG || {},
    users: window.APP_USERS || {},
    session: null, // { role, username, eid, name, genexId, tlId, tlName }
    summary: null,
    tlCache: new Map(),
    agentCache: new Map(),
    route: { name: 'overview', params: {} },
    currentMonth: '2026-11',
    currentSite: 'all',
    searchIndex: [],
    rosterSubmissions: [],
    adjustmentSubmissions: [],
    callbacks: [],
    observations: [],
  };

  // -------------------- Data loading --------------------
  async function fetchJSON(path) {
    const res = await fetch(path, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Failed to load ${path} (${res.status})`);
    return res.json();
  }

  async function loadSummary() {
    if (STATE.summary) return STATE.summary;
    STATE.summary = await fetchJSON('data/summary.json');
    // normalize
    STATE.summary.teamLeaders = STATE.summary.teamLeaders || [];
    STATE.summary.agents = STATE.summary.agents || [];
    STATE.summary.kpiCatalog = STATE.summary.kpiCatalog || [];
    STATE.currentMonth = STATE.summary.month || STATE.currentMonth;
    buildSearchIndex();
    return STATE.summary;
  }

  async function loadTL(tlId) {
    if (STATE.tlCache.has(tlId)) return STATE.tlCache.get(tlId);
    const data = await fetchJSON(`data/tl/${encodeURIComponent(tlId)}.json`);
    STATE.tlCache.set(tlId, data);
    return data;
  }

  async function loadAgent(eid) {
    const key = String(eid);
    if (STATE.agentCache.has(key)) return STATE.agentCache.get(key);
    const data = await fetchJSON(`data/agent/${encodeURIComponent(key)}.json`);
    STATE.agentCache.set(key, data);
    return data;
  }

  function buildSearchIndex() {
    const s = STATE.summary;
    if (!s) return;
    const items = [];
    for (const tl of (s.teamLeaders||[])) {
      items.push({ type:'tl', label: tl.name, meta: `TL • ${tl.process||''} • ${tl.lineManager||''}`, tlId: tl.id });
    }
    for (const a of (s.agents||[])) {
      items.push({ type:'agent', label: a.name, meta: `Agent • EID ${a.eid} • ${a.genexId||''} • ${a.tlName||'No TL mapped'}`, eid: a.eid, tlId: a.tlId });
    }
    STATE.searchIndex = items;
  }

  // -------------------- Session / Auth --------------------
  const SESSION_KEY = 'genex_portal_session';

  function saveSession() { sessionStorage.setItem(SESSION_KEY, JSON.stringify(STATE.session)); }
  function loadSession() {
    try { const raw = sessionStorage.getItem(SESSION_KEY); if (!raw) return null; return JSON.parse(raw); } catch { return null; }
  }
  function clearSession() { sessionStorage.removeItem(SESSION_KEY); STATE.session = null; }

  function isLoggedIn() { return !!STATE.session; }
  function role() { return STATE.session?.role; }
  function isAdmin() { return role() === 'admin'; }
  function isTL() { return role() === 'tl'; }
  function isAgent() { return role() === 'agent'; }

  function canSeeAll() { return isAdmin(); }
  function canSeeTeam(tlId) { return isAdmin() || (isTL() && STATE.session?.tlId === tlId); }
  function canSeeAgent(agent) {
    if (isAdmin()) return true;
    if (isTL()) return agent && STATE.session?.tlId && agent.tlId === STATE.session.tlId;
    if (isAgent()) return agent && String(agent.eid) === String(STATE.session?.eid);
    return false;
  }

  async function login(username, password) {
    await window.APP_READY;
    const users = window.APP_USERS || {};
    const uname = String(username||'').trim();
    const pass = String(password||'');
    const unameLower = uname.toLowerCase();
    const hash = await sha256Hex(pass);

    // Admin
    const adminUser = norm(users?.admin?.user || 'admin');
    const adminHash = (users?.admin?.passwordHash || '').toLowerCase();
    if (unameLower === adminUser && hash === adminHash) {
      STATE.session = { role:'admin', username: unameLower, name: 'Administrator', eid:'', genexId:'', tlId:'', tlName:'' };
      saveSession();
      return STATE.session;
    }

    // Team leader (optional)
    const tlEntry = users?.teamLeaders?.[unameLower];
    if (tlEntry && tlEntry.passwordHash && hash === tlEntry.passwordHash.toLowerCase()) {
      STATE.session = { role:'tl', username: unameLower, name: tlEntry.name || uname, eid:'', genexId: unameLower, tlId: tlEntry.tlId || '', tlName: tlEntry.name || '' };
      saveSession();
      return STATE.session;
    }

    // Agent: username is Genex ID (or EID fallback)
    const summary = await loadSummary().catch(()=>null);
    let agent = null;
    if (summary) {
      agent = (summary.agents||[]).find(a => norm(a.genexId) === unameLower || String(a.eid) === uname);
    }
    if (agent) {
      const individual = (users.individualPasswords || {})[unameLower];
      const common = users.agentCommonPasswordHash || '';
      const ok = (individual && hash === individual.toLowerCase()) || (common && hash === common.toLowerCase());
      if (ok) {
        STATE.session = {
          role:'agent', username: unameLower, name: agent.name || uname,
          eid: String(agent.eid), genexId: agent.genexId || unameLower,
          tlId: agent.tlId || '', tlName: agent.tlName || ''
        };
        saveSession();
        return STATE.session;
      }
    }

    throw new Error('Invalid username or password.');
  }

  function logout() {
    clearSession();
    location.hash = '#login';
    showScreen('login');
    toast('Logged out.', 'info');
  }

  // -------------------- Routing --------------------
  function parseHash() {
    const h = (location.hash || '').replace(/^#/, '');
    const params = new URLSearchParams(h);
    const view = params.get('v') || 'overview';
    return { name: view, params };
  }

  function setRoute(name, params={}) {
    const p = new URLSearchParams();
    p.set('v', name);
    for (const [k,v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
    }
    if (STATE.currentMonth) p.set('m', STATE.currentMonth);
    if (STATE.currentSite && STATE.currentSite !== 'all') p.set('site', STATE.currentSite);
    location.hash = '#' + p.toString();
  }

  function navigate(name, params={}, push=true) {
    // guard by role
    if (!isLoggedIn()) { showScreen('login'); return; }
    if (isAgent()) {
      const allowed = new Set(['agent','salary','callbacks','observations','requirements','settings-self']);
      // agent can only view own agent page
      if (name === 'agent') {
        params.eid = STATE.session.eid;
      } else if (name === 'tl' || name === 'overview' || name === 'kpi-drill' || name === 'requests' || name === 'settings') {
        // redirect to own performance
        name = 'agent'; params = { eid: STATE.session.eid };
      }
    }
    if (isTL()) {
      // TL can see own team only
      if (name === 'overview' || name === 'kpi-drill') { name = 'tl'; params = { tl: STATE.session.tlId }; }
      if (name === 'tl' && params.tl && params.tl !== STATE.session.tlId) { params.tl = STATE.session.tlId; }
      if (name === 'agent') {
        // will validate after load
      }
      if (name === 'settings') { /* admin only */ name = 'tl'; params = { tl: STATE.session.tlId }; }
    }

    if (push) { setRoute(name, params); return; } // hashchange will render
    STATE.route = { name, params };
    renderRoute();
  }

  window.addEventListener('hashchange', async () => {
    if (!isLoggedIn()) { showScreen('login'); return; }
    const r = parseHash();
    STATE.route = r;
    if (r.params.get('m')) STATE.currentMonth = r.params.get('m');
    if (r.params.get('site')) STATE.currentSite = r.params.get('site');
    syncTopbarControls();
    await renderRoute();
  });

  // -------------------- Screen / shell --------------------
  function showScreen(name) {
    const login = $('loginScreen');
    const welcome = $('welcomeScreen');
    const app = $('appShell');
    login.classList.toggle('active', name === 'login');
    welcome.classList.toggle('active', name === 'welcome');
    app.classList.toggle('active', name === 'app');
    document.body.classList.toggle('on-login', name === 'login');
    if (name === 'login') {
      FX.startGalaxy($('galaxyCanvas'));
    } else {
      FX.stopGalaxy();
    }
    if (name === 'welcome') {
      FX.startWarp($('warpCanvas'));
    } else {
      FX.stopWarp();
    }
  }

  function setActiveNav(viewName) {
    $$('.nav-item[data-view]').forEach(el => el.classList.toggle('active', el.dataset.view === viewName));
    $$('.bnav-item[data-view]').forEach(el => el.classList.toggle('active', el.dataset.view === viewName));
  }

  function showView(viewId) {
    $$('.view').forEach(v => v.classList.remove('active'));
    const el = $(viewId);
    if (el) el.classList.add('active');
  }

  function syncTopbarControls() {
    const monthSel = $('monthSelect');
    const siteSel = $('siteSelect');
    if (monthSel) monthSel.value = STATE.currentMonth;
    if (siteSel) siteSel.value = STATE.currentSite || 'all';
  }

  function updateShellForRole() {
    const s = STATE.session;
    if (!s) return;
    $('sidebarUserName').textContent = s.name || s.username || 'User';
    $('sidebarUserRole').textContent = s.role === 'admin' ? 'Administrator' : (s.role === 'tl' ? 'Team Leader' : 'Agent');
    const avatar = $('sidebarAvatar');
    const letter = $('sidebarAvatarLetter');
    if (letter) letter.textContent = getInitials(s.name || s.username);
    // if agent has photo, show it
    avatar.innerHTML = `<span id="sidebarAvatarLetter">${esc(getInitials(s.name || s.username))}</span>`;

    // nav
    const nav = $('sidebarNav');
    const bnav = $('bottomNav');
    const items = [];
    if (isAdmin()) {
      items.push({view:'overview', label:'Overview', icon:'home'});
      items.push({view:'salary', label:'Salary Data', icon:'money'});
      items.push({view:'callbacks', label:'Callbacks', icon:'phone'});
      items.push({view:'observations', label:'Observations', icon:'eye'});
      items.push({view:'requests', label:'Requests', icon:'inbox'});
      items.push({view:'settings', label:'Settings', icon:'gear'});
    } else if (isTL()) {
      items.push({view:'tl', label:'My Team', icon:'team', params:{tl:s.tlId}});
      items.push({view:'salary', label:'Salary Data', icon:'money'});
      items.push({view:'callbacks', label:'Callbacks', icon:'phone'});
      items.push({view:'observations', label:'Observations', icon:'eye'});
      items.push({view:'requests', label:'Requests', icon:'inbox'});
    } else {
      items.push({view:'agent', label:'My Performance', icon:'user', params:{eid:s.eid}});
      items.push({view:'salary', label:'Salary Data', icon:'money'});
      items.push({view:'callbacks', label:'Callback Input', icon:'phone'});
      items.push({view:'observations', label:'Observation', icon:'eye'});
      items.push({view:'requirements', label:'Requirement', icon:'form'});
    }
    nav.innerHTML = items.map(it => `
      <button class="nav-item" data-view="${it.view}" data-params='${esc(JSON.stringify(it.params||{}))}'>
        ${navIcon(it.icon)}
        <span>${esc(it.label)}</span>
      </button>
    `).join('') + `<div class="nav-divider"></div>
      <button class="nav-item" id="navLogoutBtn">${navIcon('logout')}<span>Logout</span></button>`;

    bnav.innerHTML = `<div class="bottom-nav-inner">
      ${items.map(it => `
        <button class="bnav-item" data-view="${it.view}" data-params='${esc(JSON.stringify(it.params||{}))}'>
          ${navIcon(it.icon)}<span>${esc(it.label)}</span>
        </button>
      `).join('')}
    </div>`;

    // wire nav clicks
    $$('.nav-item[data-view]').forEach(btn => btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      const params = JSON.parse(btn.dataset.params || '{}');
      closeSidebar();
      navigate(view, params);
    }));
    $$('.bnav-item[data-view]').forEach(btn => btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      const params = JSON.parse(btn.dataset.params || '{}');
      navigate(view, params);
    }));
    const nlb = $('navLogoutBtn');
    if (nlb) nlb.addEventListener('click', logout);

    // admin-only elements
    $$('.admin-only').forEach(el => el.style.display = isAdmin() ? '' : 'none');
    $$('.admin-only-panel').forEach(el => el.style.display = (isAdmin() || isTL()) ? '' : 'none');
    // callback list visible only to admin/TL
    const cbList = $('callbackListPanel');
    if (cbList) cbList.style.display = (isAdmin() || isTL()) ? '' : 'none';
    const cbForm = $('callbackFormPanel');
    if (cbForm) cbForm.style.display = isAgent() ? '' : (isAdmin() ? '' : ''); // admin can also submit if needed, but spec says "agent form only; agents never see the list"
    // Spec says: "Callback... agent form only ... Admin (and the team leader for their agents) sees all with filters..."
    if (cbForm) cbForm.style.display = isAgent() ? '' : 'none';
  }

  function navIcon(name) {
    const icons = {
      home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>',
      team: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M17 20v-1a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v1"/><circle cx="9" cy="7" r="4"/><path d="M23 20v-1a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
      user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M20 21a8 8 0 0 0-16 0"/><circle cx="12" cy="7" r="4"/></svg>',
      money: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7h18v10H3z"/><path d="M7 12h.01M17 12h.01M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/></svg>',
      phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.15 12.81 19.79 19.79 0 0 1 1.08 4.16 2 2 0 0 1 3.06 2h3a2 2 0 0 1 2 1.72c.13 1 .37 1.98.72 2.92a2 2 0 0 1-.45 2.11L7.09 10a16 16 0 0 0 6.91 6.91l1.27-1.27a2 2 0 0 1 2.11-.45c.94.35 1.92.59 2.92.72A2 2 0 0 1 22 16.92Z"/></svg>',
      eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.8"/></svg>',
      inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v5a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z"/></svg>',
      form: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/></svg>',
      gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1 1 0 0 0 .2 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1 1 0 0 0-1.8.2 1 1 0 0 0-.2.6V21a2 2 0 0 1-4 0v-.1a1 1 0 0 0-1.8-.2 1 1 0 0 0-1.8-.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1 1 0 0 0-.2-1.8 1 1 0 0 0-.6-.2H3a2 2 0 0 1 0-4h.1a1 1 0 0 0 .2-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1 1 0 0 0 1.8-.2 1 1 0 0 0 .2-.6V3a2 2 0 0 1 4 0v.1a1 1 0 0 0 1.8.2 1 1 0 0 0 1.8.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1 1 0 0 0 .2 1.8 1 1 0 0 0 .6.2H21a2 2 0 0 1 0 4h-.1a1 1 0 0 0-.2.6Z"/></svg>',
      logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>',
    };
    return icons[name] || icons.home;
  }

  function openSidebar() { $('sidebar').classList.add('open'); $('sidebarBackdrop').classList.add('show'); }
  function closeSidebar() { $('sidebar').classList.remove('open'); $('sidebarBackdrop').classList.remove('show'); }

  // -------------------- Rendering --------------------
  function setBreadcrumb(parts) {
    const el = $('breadcrumb');
    if (!el) return;
    el.innerHTML = parts.map((p, i) => {
      const last = i === parts.length - 1;
      const sep = i > 0 ? '<span class="crumb-sep">/</span>' : '';
      if (last || !p.route) return `${sep}<span class="${last?'crumb-current':'crumb'}">${esc(p.label)}</span>`;
      const params = encodeURIComponent(JSON.stringify(p.params||{}));
      return `${sep}<a href="#" data-nav="${esc(p.route)}" data-params="${params}">${esc(p.label)}</a>`;
    }).join('');
    $$('#breadcrumb [data-nav]').forEach(a => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        navigate(a.dataset.nav, JSON.parse(decodeURIComponent(a.dataset.params||'%7B%7D')));
      });
    });
  }

  function setPageBg(mode) {
    const canvas = $('bgCanvas');
    if (canvas) FX.startPageBg(canvas, mode);
  }

  function kpiCardsFromObject(kpiObj, opts={}) {
    // kpiObj: { "Label": {raw, score, percent, number} }
    const entries = Object.entries(kpiObj||{});
    if (!entries.length) return '<div class="empty-state">No KPI data available for this scope.</div>';
    return entries.map(([label, v]) => {
      const raw = v?.raw ?? v?.value ?? v?.percent ?? v?.number ?? '--';
      const score = v?.score;
      const hasScore = score !== undefined && score !== null && score !== '';
      const badge = hasScore ? `<span class="kpi-badge info">Score ${esc(score)}</span>` : `<span class="kpi-badge neutral">From report</span>`;
      const meta = hasScore ? `Raw: ${esc(String(raw))}` : `Value from source report`;
      return `
        <button class="kpi-card" data-kpi-label="${esc(label)}">
          <div class="kpi-card-top">
            <div class="kpi-card-label">${esc(label)}</div>
            <div class="kpi-card-icon">📊</div>
          </div>
          <div class="kpi-card-value">${esc(String(raw))}</div>
          <div class="kpi-card-meta">${meta}</div>
          <div class="kpi-card-foot">
            ${badge}
            <span class="kpi-card-link">Open</span>
          </div>
        </button>`;
    }).join('');
  }

  function wireKpiCards(containerId, onClick) {
    $$('#' + containerId + ' .kpi-card[data-kpi-label]').forEach(card => {
      card.addEventListener('click', () => onClick(card.dataset.kpiLabel));
    });
  }

  async function renderOverview() {
    showView('view-overview');
    setActiveNav('overview');
    setPageBg('space');
    setBreadcrumb([{label:'CTG & DHK', route:'overview', params:{}}, {label:'Overview'}]);

    const s = await loadSummary();
    const office = s.office || {};
    $('overviewSub').textContent = `All team leaders and agents performance snapshot. Source: ${s.sourceFile || 'portal data'} (${s.month || ''}).`;
    $('statSite').textContent = office.site || 'CTG & DHK';
    $('statTLs').textContent = String(office.tlCount ?? (s.teamLeaders||[]).length);
    $('statAgents').textContent = String(office.agentCount ?? (s.agents||[]).length);
    $('statAvgScore').textContent = office.avgFinalPct != null ? fmtPct(office.avgFinalPct) : (office.avgFinalScore != null ? fmtNum(office.avgFinalScore) : '--');
    $('statMonth').textContent = s.month || STATE.currentMonth;

    // KPI cards (office-level): show the catalog as cards; values come from TL average where possible
    const catalog = s.kpiCatalog || [];
    const cards = catalog.map(k => {
      // compute average across TLs for this label
      const vals = [];
      for (const tl of (s.teamLeaders||[])) {
        // TL KPI values are in tl shards, but summary doesn't carry them. We'll show TL-count based card.
      }
      return { label: k.label, key: k.key };
    });
    // We don't have office-level per-KPI aggregates in summary from PDF bootstrap.
    // Show summary-level key metrics as cards instead.
    const overviewCards = [
      { label:'Final Score (Avg)', value: office.avgFinalScore != null ? fmtNum(office.avgFinalScore) : '--', meta:'Average of TL final scores (from report)', badge:'Office', cls:'' },
      { label:'Final % (Avg)', value: office.avgFinalPct != null ? fmtPct(office.avgFinalPct) : '--', meta:'Average final % across TLs', badge:'Office', cls:'' },
      { label:'Team Leaders', value: String(office.tlCount ?? 0), meta:'Active TLs in report', badge:'Count', cls:'' },
      { label:'Agents', value: String(office.agentCount ?? 0), meta:'Agents in report', badge:'Count', cls:'' },
      { label:'A+ / A', value: String((office.gradeDistribution?.A||0) + (office.gradeDistribution?.['A+']||0)), meta:'Top grade TL count', badge:'Grade', cls:'good' },
      { label:'B', value: String(office.gradeDistribution?.B||0), meta:'B grade TL count', badge:'Grade', cls:'warn' },
      { label:'C / D', value: String((office.gradeDistribution?.C||0) + (office.gradeDistribution?.D||0)), meta:'C/D grade TL count', badge:'Grade', cls:'bad' },
    ];
    // Add KPI catalog cards (drilldown entry points)
    for (const k of catalog) {
      overviewCards.push({
        label: k.label,
        value: 'View TL-wise',
        meta: 'Click to see Team Leader wise breakdown',
        badge: 'KPI',
        cls: '',
        drillKey: k.key,
        drillLabel: k.label
      });
    }

    $('overviewKpiCards').innerHTML = overviewCards.map(c => `
      <button class="kpi-card ${esc(c.cls||'')}" data-kpi-label="${esc(c.drillLabel || c.label)}" data-kpi-key="${esc(c.drillKey||'')}">
        <div class="kpi-card-top">
          <div class="kpi-card-label">${esc(c.label)}</div>
          <div class="kpi-card-icon">📊</div>
        </div>
        <div class="kpi-card-value" style="${String(c.value).length>10?'font-size:18px':''}">${esc(String(c.value))}</div>
        <div class="kpi-card-meta">${esc(c.meta||'')}</div>
        <div class="kpi-card-foot">
          <span class="kpi-badge ${esc(c.cls||'neutral')}">${esc(c.badge||'')}</span>
          <span class="kpi-card-link">Open</span>
        </div>
      </button>
    `).join('');

    wireKpiCards('overviewKpiCards', (label) => {
      navigate('kpi-drill', { kpi: label });
    });

    renderTLLeaderboard(s.teamLeaders||[]);
    renderGradeDistribution(office.gradeDistribution || {});
    renderTLTable(s.teamLeaders||[]);
  }

  function renderTLLeaderboard(tls) {
    const sorted = [...tls].sort((a,b) => (b.avgFinalPct??b.finalPct??-1) - (a.avgFinalPct??a.finalPct??-1));
    $('tlLeaderboardBody').innerHTML = sorted.length ? sorted.map((t, i) => `
      <tr>
        <td>${i+1}</td>
        <td class="clickable" data-tl="${esc(t.id)}">${esc(t.name)}</td>
        <td>${esc(t.lineManager||'--')}</td>
        <td>${esc(t.process||'--')}</td>
        <td>${esc(String(t.agentCount ?? '--'))}</td>
        <td>${t.avgFinalPct != null ? fmtPct(t.avgFinalPct) : (t.finalPct != null ? fmtPct(t.finalPct) : '--')}</td>
        <td>${gradePill(t.category)}</td>
      </tr>
    `).join('') : '<tr><td colspan="7" class="empty-cell">No team leaders found.</td></tr>';
    $$('#tlLeaderboardBody [data-tl]').forEach(el => el.addEventListener('click', () => navigate('tl', {tl: el.dataset.tl})));
  }

  function renderGradeDistribution(dist) {
    const entries = Object.entries(dist || {}).filter(([k]) => k !== 'Unknown');
    const order = ['A+','A','B','C','D'];
    const sorted = entries.sort((a,b)=> order.indexOf(a[0]) - order.indexOf(b[0]));
    const total = sorted.reduce((s,[,v])=>s+v,0) || 1;
    $('gradeBars').innerHTML = sorted.map(([k,v]) => `
      <div class="grade-bar-row">
        <div class="grade-bar-label">${esc(k)}</div>
        <div class="grade-bar-track"><div class="grade-bar-fill" style="width:${(v/total*100).toFixed(1)}%"></div></div>
        <div class="grade-bar-val">${v}</div>
      </div>
    `).join('') || '<div class="empty-state">No grade data.</div>';

    // simple donut
    const canvas = $('gradeDonut');
    if (canvas) {
      const ctx = canvas.getContext('2d');
      const w = canvas.width, h = canvas.height, cx=w/2, cy=h/2, r=90, inner=55;
      ctx.clearRect(0,0,w,h);
      const colors = { 'A+':'#2ecc8a','A':'#4fd3a5','B':'#f2b84b','C':'#ff9f6b','D':'#ff6b6b','Unknown':'#8899aa' };
      let start = -Math.PI/2;
      sorted.forEach(([k,v]) => {
        const angle = (v/total) * Math.PI*2;
        ctx.beginPath(); ctx.moveTo(cx,cy); ctx.arc(cx,cy,r,start,start+angle); ctx.closePath();
        ctx.fillStyle = colors[k] || '#8899aa'; ctx.fill();
        start += angle;
      });
      // hole
      ctx.beginPath(); ctx.arc(cx,cy,inner,0,Math.PI*2); ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--surface-solid').trim() || '#13294a'; ctx.fill();
      ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--text').trim() || '#fff';
      ctx.font = '700 22px Poppins'; ctx.textAlign='center'; ctx.textBaseline='middle';
      ctx.fillText(String(total), cx, cy-6);
      ctx.font = '11px Poppins'; ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--text-muted').trim() || '#a9bdd8';
      ctx.fillText('TLs', cx, cy+14);
      $('gradeLegend').innerHTML = sorted.map(([k,v]) => `<div class="legend-item"><span class="legend-dot" style="background:${colors[k]||'#8899aa'}"></span><span>${esc(k)}: <strong style="color:var(--text)">${v}</strong></span></div>`).join('');
    }
  }

  function renderTLTable(tls) {
    const q = norm($('tlSearchInput')?.value);
    let rows = [...tls];
    if (q) rows = rows.filter(t => norm(t.name).includes(q) || norm(t.lineManager).includes(q) || norm(t.process).includes(q));
    rows.sort((a,b)=>(a.rank??999)-(b.rank??999));
    $('tlTableBody').innerHTML = rows.length ? rows.map(t => `
      <tr>
        <td class="clickable" data-tl="${esc(t.id)}">${esc(t.name)}</td>
        <td>${esc(t.lineManager||'--')}</td>
        <td>${esc(t.process||'--')}</td>
        <td>${esc(String(t.agentCount ?? '--'))}</td>
        <td>${t.avgFinalPct != null ? fmtPct(t.avgFinalPct) : (t.finalPct != null ? fmtPct(t.finalPct) : '--')}</td>
        <td>${gradePill(t.category)}</td>
        <td>${t.rank ?? '--'}</td>
        <td>${statusPill(t.status || 'Active')}</td>
      </tr>
    `).join('') : '<tr><td colspan="8" class="empty-cell">No team leaders match.</td></tr>';
    $$('#tlTableBody [data-tl]').forEach(el => el.addEventListener('click', () => navigate('tl', {tl: el.dataset.tl})));
  }

  async function renderKpiDrill(kpiLabel) {
    showView('view-kpi-drill');
    setActiveNav('overview');
    setPageBg('space');
    setBreadcrumb([
      {label:'CTG & DHK', route:'overview', params:{}},
      {label:'KPI Drill-down'},
      {label:kpiLabel}
    ]);
    $('kpiDrillTitle').textContent = kpiLabel;
    $('kpiDrillSub').textContent = `Team-leader-wise breakdown for "${kpiLabel}". Source: ${STATE.summary?.sourceFile || 'report'}.`;

    const tls = STATE.summary?.teamLeaders || [];
    // Try to load TL shards for this KPI value (best effort)
    const rows = [];
    for (const tl of tls) {
      let value = '--', score = '--';
      try {
        const shard = await loadTL(tl.id);
        const k = shard.tlKpi || {};
        // find matching key by label
        const matchKey = Object.keys(k).find(x => norm(x) === norm(kpiLabel) || norm(x).includes(norm(kpiLabel)) || norm(kpiLabel).includes(norm(x)));
        if (matchKey) {
          value = k[matchKey]?.raw ?? k[matchKey]?.value ?? '--';
          score = k[matchKey]?.score ?? '--';
        }
      } catch (e) { /* ignore */ }
      rows.push({
        tlId: tl.id,
        name: tl.name,
        lineManager: tl.lineManager || '--',
        process: tl.process || '--',
        agentCount: tl.agentCount ?? '--',
        value,
        score,
        finalPct: tl.avgFinalPct ?? tl.finalPct,
        category: tl.category || '--',
        rank: tl.rank ?? '--'
      });
    }

    $('kpiDrillThead').innerHTML = `<tr>
      <th>Team Leader</th><th>Line Manager</th><th>Process</th><th>Agents</th>
      <th>${esc(kpiLabel)} (Value)</th><th>Score</th><th>Final %</th><th>Category</th><th>Rank</th>
    </tr>`;
    const renderRows = (filter='') => {
      const q = norm(filter);
      const filtered = rows.filter(r => !q || norm(r.name).includes(q) || norm(r.lineManager).includes(q));
      $('kpiDrillTbody').innerHTML = filtered.length ? filtered.map(r => `
        <tr>
          <td class="clickable" data-tl="${esc(r.tlId)}">${esc(r.name)}</td>
          <td>${esc(r.lineManager)}</td>
          <td>${esc(r.process)}</td>
          <td>${esc(String(r.agentCount))}</td>
          <td>${esc(String(r.value))}</td>
          <td>${esc(String(r.score))}</td>
          <td>${r.finalPct != null ? fmtPct(r.finalPct) : '--'}</td>
          <td>${gradePill(r.category)}</td>
          <td>${esc(String(r.rank))}</td>
        </tr>
      `).join('') : '<tr><td colspan="9" class="empty-cell">No rows.</td></tr>';
      $$('#kpiDrillTbody [data-tl]').forEach(el => el.addEventListener('click', () => navigate('tl', {tl: el.dataset.tl})));
    };
    renderRows('');
    $('kpiDrillSearch').oninput = debounce((e)=>renderRows(e.target.value), 200);
    $('exportKpiDrillBtn').onclick = () => downloadCSV(`kpi_${kpiLabel.replace(/[^a-z0-9]+/gi,'_').toLowerCase()}.csv`, rows.map(r => ({
      team_leader: r.name, line_manager: r.lineManager, process: r.process, agents: r.agentCount,
      value: r.value, score: r.score, final_pct: r.finalPct, category: r.category, rank: r.rank
    })));
  }

  async function renderTLPage(tlId) {
    if (!tlId) { toast('Team leader not found.', 'warn'); navigate('overview'); return; }
    if (isTL() && STATE.session.tlId !== tlId) { toast('Access limited to your own team.', 'warn'); tlId = STATE.session.tlId; }
    showView('view-tl');
    setActiveNav(isTL() ? 'tl' : 'overview');
    setPageBg('space');

    let shard;
    try { shard = await loadTL(tlId); } catch (e) {
      toast('Could not load team leader data: ' + e.message, 'bad');
      $('tlPageTitle').textContent = 'Team Leader not found';
      return;
    }

    const tlName = shard.tlName || tlId;
    setBreadcrumb([
      {label:'CTG & DHK', route:'overview', params:{}},
      {label: tlName}
    ]);

    $('tlPageTitle').textContent = tlName;
    $('tlPageSub').textContent = `${shard.lineManager || ''} • ${shard.process || ''} • ${shard.month || STATE.currentMonth} • ${shard.agentCount || 0} agents`;
    $('tlHeroName').textContent = tlName;
    $('tlHeroMeta').textContent = `Line Manager: ${shard.lineManager || '--'} • Process: ${shard.process || '--'} • Month: ${shard.month || STATE.currentMonth}`;
    $('tlAvatarLetter').textContent = getInitials(tlName);
    $('tlHeroBadges').innerHTML = `
      ${gradePill(shard.category)}
      <span class="pill neutral">Rank ${esc(String(shard.rank ?? '--'))}</span>
      <span class="pill neutral">${esc(String(shard.agentCount ?? 0))} agents</span>
    `;

    const pct = shard.finalPct ?? null;
    $('tlScoreValue').textContent = pct != null ? fmtPct(pct, 1) : (shard.finalScore != null ? fmtScore(shard.finalScore) : '--');
    setRing('tlScoreRing', pct);

    // KPI cards
    const kpi = shard.tlKpi || {};
    $('tlKpiCards').innerHTML = kpiCardsFromObject(kpi);
    wireKpiCards('tlKpiCards', (label) => navigate('kpi-drill', { kpi: label }));

    // Agents table
    const agents = shard.agents || [];
    const renderAgents = (filter='') => {
      const q = norm(filter);
      const filtered = agents.filter(a => !q || norm(a.name).includes(q) || norm(a.eid).includes(q) || norm(a.genexId).includes(q));
      $('tlAgentsBody').innerHTML = filtered.length ? filtered.map(a => `
        <tr>
          <td class="clickable" data-agent="${esc(a.eid)}">
            <div style="display:flex;align-items:center;gap:10px;">
              <div style="width:32px;height:32px;border-radius:10px;background:#1a2f4f;border:1px solid rgba(212,160,23,0.3);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#f0c24a;overflow:hidden;flex-shrink:0;">
                ${a.photoThumb ? `<img src="${esc(a.photoThumb)}" alt="" style="width:100%;height:100%;object-fit:cover;">` : esc(getInitials(a.name))}
              </div>
              <span>${esc(a.name)}</span>
            </div>
          </td>
          <td>${esc(a.eid)}</td>
          <td>${esc(a.genexId || '--')}</td>
          <td>${esc(a.process || '--')}</td>
          <td>${a.finalPct != null ? fmtPct(a.finalPct) : '--'}</td>
          <td>${a.category ? gradePill(a.category) : '<span class="pill neutral">--</span>'}</td>
          <td>${statusPill(a.status || 'Unknown')}</td>
        </tr>
      `).join('') : `<tr><td colspan="7" class="empty-cell">${agents.length === 0 ? 'No agent mapping available from the PDF bootstrap. Upload the source Excel to build full agent-team mapping.' : 'No agents match.'}</td></tr>`;
      $$('#tlAgentsBody [data-agent]').forEach(el => el.addEventListener('click', () => navigate('agent', {eid: el.dataset.agent, tl: tlId})));
    };
    renderAgents('');
    $('tlAgentSearch').oninput = debounce((e)=>renderAgents(e.target.value), 200);
    $('tlAgentNote').textContent = agents.length === 0
      ? 'Agent-to-TL mapping is not available from the PDF-only bootstrap. The real Excel build (scripts/build_data.py) will populate this list automatically.'
      : `${agents.length} agent(s) in this team. Click an agent name to open full details.`;
    $('exportTlAgentsBtn').onclick = () => downloadCSV(`tl_${tlId}_agents.csv`, agents.map(a => ({
      tl: tlName, agent: a.name, eid: a.eid, genex_id: a.genexId, process: a.process, final_pct: a.finalPct, category: a.category, status: a.status
    })));
  }

  function setRing(id, pct) {
    const ring = $(id);
    if (!ring) return;
    const circumference = 2 * Math.PI * 52; // r=52
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    ring.style.strokeDasharray = String(circumference);
    ring.style.strokeDashoffset = String(circumference * (1 - clamped/100));
    // color
    let color = '#ff6b6b';
    if (clamped >= 80) color = '#2ecc8a';
    else if (clamped >= 75) color = '#f2b84b';
    ring.style.stroke = color;
  }

  async function renderAgentPage(eid, fromTlId) {
    if (!eid) {
      if (isAgent()) eid = STATE.session.eid;
      else { navigate('overview'); return; }
    }
    // access check
    if (isAgent() && String(eid) !== String(STATE.session.eid)) {
      toast('You can only view your own performance.', 'warn');
      eid = STATE.session.eid;
    }

    showView('view-agent');
    setActiveNav(isAgent() ? 'agent' : (isTL() ? 'tl' : 'overview'));
    setPageBg('aurora');

    let agent;
    try { agent = await loadAgent(eid); } catch (e) {
      // fallback: try to find in summary
      const s = await loadSummary();
      const found = (s.agents||[]).find(a => String(a.eid) === String(eid));
      if (found) {
        agent = {
          eid: found.eid, name: found.name, genexId: found.genexId, tlId: found.tlId, tlName: found.tlName,
          month: s.month, finalScore: found.finalScore, finalPct: found.finalPct, category: found.category,
          kpi: {}, attendance:[], dkb:[], lag:[], overbreak:[], cfs:[], aht:[], qualityCalls:[], escalations:[], serviceComplaints:[], salary:{}, punch:[]
        };
      } else {
        toast('Agent not found: ' + eid, 'bad');
        return;
      }
    }

    // TL access check
    if (isTL() && agent.tlId && agent.tlId !== STATE.session.tlId) {
      toast('Access limited to your own team.', 'warn');
      navigate('tl', {tl: STATE.session.tlId});
      return;
    }

    const tlId = fromTlId || agent.tlId || '';
    const tlName = agent.tlName || (tlId ? (STATE.summary?.teamLeaders||[]).find(t=>t.id===tlId)?.name : '') || '';
    const crumbs = [{label:'CTG & DHK', route: isAdmin() ? 'overview' : null, params:{}}];
    if (tlName && (isAdmin() || isTL())) crumbs.push({label: tlName, route:'tl', params:{tl: tlId}});
    crumbs.push({label: agent.name || eid});
    setBreadcrumb(crumbs);

    $('agentPageTitle').textContent = isAgent() ? 'My Performance' : agent.name;
    $('agentPageSub').textContent = `${agent.genexId || ''} • EID ${agent.eid} • ${tlName ? 'TL: '+tlName+' • ' : ''}${agent.month || STATE.currentMonth}`;

    $('agentHeroName').textContent = agent.name || '--';
    $('agentHeroMeta').textContent = `EID: ${agent.eid} • Genex ID: ${agent.genexId || '--'} • TL: ${tlName || '--'} • Month: ${agent.month || STATE.currentMonth}`;
    $('agentAvatarLetter').textContent = getInitials(agent.name);
    const avatar = $('agentAvatar');
    if (agent.photo) {
      avatar.innerHTML = `<img src="${esc(agent.photo)}?v=${encodeURIComponent(STATE.summary?.month||'1')}" alt="${esc(agent.name)}" onerror="this.remove();this.parentElement.innerHTML='<span>${esc(getInitials(agent.name))}</span>'">`;
    } else {
      avatar.innerHTML = `<span id="agentAvatarLetter">${esc(getInitials(agent.name))}</span>`;
    }
    $('agentHeroBadges').innerHTML = `
      ${agent.category ? gradePill(agent.category) : '<span class="pill neutral">No category</span>'}
      ${agent.process ? `<span class="pill neutral">${esc(agent.process)}</span>` : ''}
      ${agent.status ? statusPill(agent.status) : ''}
    `;

    const pct = agent.finalPct;
    $('agentScoreValue').textContent = pct != null ? fmtPct(pct, 1) : (agent.finalScore != null ? fmtScore(agent.finalScore) : '--');
    setRing('agentScoreRing', pct);

    // KPI cards
    const kpi = agent.kpi || {};
    const kpiKeys = Object.keys(kpi);
    if (kpiKeys.length) {
      $('agentKpiCards').innerHTML = kpiCardsFromObject(kpi);
      wireKpiCards('agentKpiCards', (label) => showAgentDetail(agent, label));
    } else {
      // Show placeholder cards from catalog so the page isn't empty
      const catalog = (STATE.summary?.kpiCatalog || []);
      const placeholders = catalog.length ? catalog : [
        {label:'Final Score'},{label:'AHT'},{label:'CE %'},{label:'FCR %'},{label:'CSAT %'},
        {label:'Adherence %'},{label:'Shrinkage %'},{label:'DKB'},{label:'Quiz %'},{label:'Lag'}
      ];
      $('agentKpiCards').innerHTML = placeholders.map(k => `
        <div class="kpi-card" data-kpi-label="${esc(k.label)}">
          <div class="kpi-card-top">
            <div class="kpi-card-label">${esc(k.label)}</div>
            <div class="kpi-card-icon">📊</div>
          </div>
          <div class="kpi-card-value">--</div>
          <div class="kpi-card-meta">Detail available after Excel build</div>
          <div class="kpi-card-foot">
            <span class="kpi-badge neutral">Pending</span>
            <span class="kpi-card-link">Details</span>
          </div>
        </div>
      `).join('') + `
        <div class="kpi-card" data-kpi-label="Attendance">
          <div class="kpi-card-top"><div class="kpi-card-label">Attendance</div><div class="kpi-card-icon">📅</div></div>
          <div class="kpi-card-value">${agent.attendance?.length || 0}</div>
          <div class="kpi-card-meta">Rows from Schedule Attendance Raw</div>
          <div class="kpi-card-foot"><span class="kpi-badge neutral">Detail</span><span class="kpi-card-link">Open</span></div>
        </div>
        <div class="kpi-card" data-kpi-label="DKB">
          <div class="kpi-card-top"><div class="kpi-card-label">DKB Attendance</div><div class="kpi-card-icon">🗓️</div></div>
          <div class="kpi-card-value">${agent.dkb?.length || 0}</div>
          <div class="kpi-card-meta">Present/Absent dates</div>
          <div class="kpi-card-foot"><span class="kpi-badge neutral">Detail</span><span class="kpi-card-link">Open</span></div>
        </div>
        <div class="kpi-card" data-kpi-label="Quality">
          <div class="kpi-card-top"><div class="kpi-card-label">Quality Calls (CE/NCE)</div><div class="kpi-card-icon">🎧</div></div>
          <div class="kpi-card-value">${agent.qualityCalls?.length || 0}</div>
          <div class="kpi-card-meta">Calls from quality raw</div>
          <div class="kpi-card-foot"><span class="kpi-badge neutral">Detail</span><span class="kpi-card-link">Open</span></div>
        </div>
        <div class="kpi-card" data-kpi-label="Escalation">
          <div class="kpi-card-top"><div class="kpi-card-label">Escalation</div><div class="kpi-card-icon">⚠️</div></div>
          <div class="kpi-card-value">${agent.escalations?.length || 0}</div>
          <div class="kpi-card-meta">Invalid tickets</div>
          <div class="kpi-card-foot"><span class="kpi-badge neutral">Detail</span><span class="kpi-card-link">Open</span></div>
        </div>
        <div class="kpi-card" data-kpi-label="Service Delivery">
          <div class="kpi-card-top"><div class="kpi-card-label">Service Delivery</div><div class="kpi-card-icon">📦</div></div>
          <div class="kpi-card-value">${agent.serviceComplaints?.length || 0}</div>
          <div class="kpi-card-meta">Complaints</div>
          <div class="kpi-card-foot"><span class="kpi-badge neutral">Detail</span><span class="kpi-card-link">Open</span></div>
        </div>
      `;
      wireKpiCards('agentKpiCards', (label) => showAgentDetail(agent, label));
    }

    // Roster banner (for logged-in agent)
    const banner = $('agentRosterBanner');
    if (isAgent() && String(STATE.session.eid) === String(eid)) {
      const tomorrow = addDaysISO(todayISO(), 1);
      const submitted = (STATE.rosterSubmissions||[]).some(r => String(r.agentEid) === String(eid) && r.forDate === tomorrow);
      banner.style.display = submitted ? 'none' : 'flex';
    } else {
      banner.style.display = 'none';
    }

    $('agentDetailBody').innerHTML = '<div class="empty-state">Select a KPI card to see details.</div>';
    $('agentDetailTitle').textContent = 'Detail';
  }

  function showAgentDetail(agent, label) {
    $('agentDetailTitle').textContent = label + ' — Detail';
    const panel = $('agentDetailPanel');
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    // If agent has kpi value
    const kpi = agent.kpi || {};
    const matchKey = Object.keys(kpi).find(x => norm(x) === norm(label));
    if (matchKey) {
      const v = kpi[matchKey];
      $('agentDetailBody').innerHTML = `
        <div class="detail-kv">
          <div class="kv"><span class="k">Parameter</span><span class="v">${esc(matchKey)}</span></div>
          <div class="kv"><span class="k">Value</span><span class="v">${esc(String(v.raw ?? v.value ?? '--'))}</span></div>
          <div class="kv"><span class="k">Score</span><span class="v">${esc(String(v.score ?? '--'))}</span></div>
          <div class="kv"><span class="k">Source</span><span class="v">${esc(agent.sourceType || 'portal data')}</span></div>
        </div>
        <p class="panel-subtext" style="margin-top:14px;">Full row-level detail (dates/calls/tickets) appears here when the source Excel raw sheets are built.</p>
      `;
      return;
    }

    // Detail by known sections
    const lname = norm(label);
    const renderRows = (rows, cols) => {
      if (!rows || !rows.length) return '<div class="empty-state">No detail rows available yet. This will populate when the source Excel raw sheet is built.</div>';
      return `<div class="table-wrap"><table class="data-table"><thead><tr>${cols.map(c=>`<th>${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
        ${rows.map(r=>`<tr>${cols.map(c=>`<td>${esc(String(r[c.key] ?? '--'))}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>`;
    };

    if (lname.includes('attendance') && !lname.includes('dkb')) {
      $('agentDetailBody').innerHTML = renderRows(agent.attendance, [
        {key:'date',label:'Date'},{key:'shift',label:'Shift'},{key:'requiredLogin',label:'Required Login'},
        {key:'actualLogin',label:'Actual Login'},{key:'actualLogout',label:'Actual Logout'},
        {key:'state',label:'Login Logout State'},{key:'deductionReason',label:'Deduction Reason'}
      ]);
      return;
    }
    if (lname.includes('dkb')) {
      $('agentDetailBody').innerHTML = renderRows(agent.dkb, [
        {key:'date',label:'Date'},{key:'status',label:'Present/Absent'},{key:'note',label:'Note'}
      ]);
      return;
    }
    if (lname.includes('quality') || lname.includes('ce') || lname.includes('nce')) {
      $('agentDetailBody').innerHTML = renderRows(agent.qualityCalls, [
        {key:'date',label:'Date'},{key:'callId',label:'Call ID'},{key:'number',label:'Number (masked)'},
        {key:'type',label:'CE/NCE'},{key:'topic',label:'Topic'},{key:'reason',label:'Reason'},
        {key:'auditParty',label:'Audit Party'},{key:'auditor',label:'Auditor'}
      ]);
      return;
    }
    if (lname.includes('escalation')) {
      $('agentDetailBody').innerHTML = renderRows(agent.escalations, [
        {key:'ticketId',label:'Ticket ID'},{key:'msisdn',label:'MSISDN (masked)'},{key:'category',label:'Category'},
        {key:'subCategory',label:'Sub Category'},{key:'createdDate',label:'Created Date'},{key:'createdBy',label:'Created By'},
        {key:'accuracy',label:'Accuracy'},{key:'comment',label:'Front-line Comments'}
      ]);
      return;
    }
    if (lname.includes('service')) {
      $('agentDetailBody').innerHTML = renderRows(agent.serviceComplaints, [
        {key:'date',label:'Date'},{key:'customerNumber',label:'Customer (masked)'},{key:'issue',label:'Issue'},{key:'status',label:'Status'}
      ]);
      return;
    }
    if (lname.includes('lag')) {
      $('agentDetailBody').innerHTML = renderRows(agent.lag, [
        {key:'date',label:'Date'},{key:'targetReady',label:'Target Ready'},{key:'systemReady',label:'System Ready'},{key:'lag',label:'Lag'}
      ]);
      return;
    }
    if (lname.includes('overbreak') || lname.includes('break')) {
      $('agentDetailBody').innerHTML = renderRows(agent.overbreak, [
        {key:'date',label:'Date'},{key:'breakTime',label:'Break Time'},{key:'targetBreak',label:'Target Break'},{key:'overbreak',label:'Overbreak'}
      ]);
      return;
    }

    $('agentDetailBody').innerHTML = `<div class="empty-state">No detail rows available for "${esc(label)}" yet. This will populate when the source Excel raw sheet is built.</div>`;
  }

  // -------------------- Salary --------------------
  function renderSalary() {
    showView('view-salary');
    setActiveNav('salary');
    setPageBg('coins');
    setBreadcrumb([{label: isAdmin() ? 'CTG & DHK' : (STATE.session?.name || 'Home'), route: isAdmin() ? 'overview' : null}, {label:'Salary Data'}]);

    const cfg = STATE.config?.salaryRates || {};
    const basic = cfg.basicPerHour || {Premium:57, Mass:50};
    const bonus = cfg.kpiBonusPerHour || {A:10,B:8,C:5,D:0};
    const breakPct = cfg.breakPercent ?? 11.5;

    // If agent, show their own; admin sees note
    const cycle = $('salaryCycleSelect').value;
    const isCurrent = cycle === 'current';
    $('salaryNote').textContent = isCurrent
      ? `Current expected salary (in progress). Premium rate for everyone in current cycle. Break % ${breakPct}%. Only days present in data will count (Excel build required).`
      : `Previous salary cycle (16th to 15th). Basic by skill + KPI bonus by bucket. Break % ${breakPct}%.`;

    // Default demo numbers from config only (no invented per-agent data)
    $('salaryTotal').textContent = '৳ --';
    $('salaryHours').textContent = '--';
    $('salaryBasicRate').textContent = `Premium ${basic.Premium} / Mass ${basic.Mass}`;
    $('salaryBonusRate').textContent = `A+ ${bonus['A+']??bonus.A} / A ${bonus.A} / B ${bonus.B} / C ${bonus.C} / D ${bonus.D}`;
    $('salaryBucket').textContent = isAgent() ? '--' : 'Per agent';

    $('salaryBreakdown').innerHTML = `
      <div class="breakdown-row"><span class="k">Cycle</span><span class="v">${isCurrent ? 'Current expected (in progress)' : 'Previous (16th → 15th)'}</span></div>
      <div class="breakdown-row"><span class="k">Basic rate (per hour)</span><span class="v">Premium ৳${basic.Premium} / Mass ৳${basic.Mass}</span></div>
      <div class="breakdown-row"><span class="k">KPI bonus (per hour)</span><span class="v">A/A+ ৳${bonus['A+']??bonus.A}, B ৳${bonus.B}, C ৳${bonus.C}, D ৳${bonus.D}</span></div>
      <div class="breakdown-row"><span class="k">Break %</span><span class="v">${breakPct}%</span></div>
      <div class="breakdown-row"><span class="k">Formula</span><span class="v">Total hours × (Basic + KPI bonus)</span></div>
      <div class="breakdown-row"><span class="k">Data source</span><span class="v">${STATE.summary?.sourceType === 'pdf-bootstrap (NOT full Excel build)' ? 'Excel build required for daily salary rows' : 'Salary sheet'}</span></div>
    `;

    $('salaryDailyBody').innerHTML = `<tr><td colspan="6" class="empty-cell">Daily salary rows will appear after the source Excel (Salary Data sheet) is built. The portal is ready to display both cycles.</td></tr>`;
    drawSalaryChart([]);
  }

  function drawSalaryChart(rows) {
    const canvas = $('salaryChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0,0,w,h);
    // background
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.fillRect(0,0,w,h);
    if (!rows || !rows.length) {
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.font = '14px Poppins';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('No daily salary data yet (Excel build required)', w/2, h/2);
      return;
    }
    const max = Math.max(...rows.map(r=>Number(r.total||0)), 1);
    const pad = {l:40,r:20,t:20,b:40};
    const bw = (w - pad.l - pad.r) / rows.length;
    rows.forEach((r,i) => {
      const val = Number(r.total||0);
      const bh = (val/max) * (h - pad.t - pad.b);
      const x = pad.l + i*bw + bw*0.15;
      const y = h - pad.b - bh;
      const barW = bw*0.7;
      const g = ctx.createLinearGradient(0,y,0,h-pad.b);
      g.addColorStop(0,'#7ef0bf'); g.addColorStop(1,'#2a8f6a');
      ctx.fillStyle = g;
      ctx.fillRect(x,y,barW,bh);
    });
    ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.beginPath(); ctx.moveTo(pad.l,h-pad.b); ctx.lineTo(w-pad.r,h-pad.b); ctx.stroke();
  }

  // -------------------- Callbacks / Observations / Requirements (local fallback) --------------------
  const STORE_KEY = 'genex_portal_local_forms_v1';
  function loadLocalStore() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch { return {}; }
  }
  function saveLocalStore(data) { localStorage.setItem(STORE_KEY, JSON.stringify(data)); }
  function getStoreList(kind) { const s = loadLocalStore(); return Array.isArray(s[kind]) ? s[kind] : []; }
  function setStoreList(kind, list) { const s = loadLocalStore(); s[kind] = list; saveLocalStore(s); }
  function pushStoreItem(kind, item) { const list = getStoreList(kind); list.unshift(item); setStoreList(kind, list); return item; }
  function updateStoreItem(kind, id, patch) { const list = getStoreList(kind); const i=list.findIndex(x=>x.id===id); if(i>=0){ list[i]={...list[i],...patch}; setStoreList(kind,list); } }

  function backendUrl() { return (localStorage.getItem('portal_backend_url') || STATE.config?.backendUrl || '').trim(); }
  async function backendPost(payload) {
    const url = backendUrl();
    if (!url) throw new Error('No backend URL configured.');
    const res = await fetch(url, { method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'}, body: JSON.stringify(payload) });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = { ok:false, error:'Invalid JSON response', raw:text }; }
    if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP '+res.status));
    return data;
  }

  function renderCallbacks() {
    showView('view-callbacks');
    setActiveNav('callbacks');
    setPageBg('ripples');
    setBreadcrumb([{label: isAdmin()?'CTG & DHK':(STATE.session?.name||'Home'), route:isAdmin()?'overview':null}, {label:'Pending Callback Input'}]);

    // supervisors
    const supSel = $('cbSupervisor');
    const sups = STATE.config?.floorSupervisors || [];
    supSel.innerHTML = '<option value="">Select supervisor</option>' + sups.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('');
    // default due
    const due = $('cbDue');
    if (due && !due.value) {
      const d = new Date(Date.now() + 24*60*60*1000);
      const pad=n=>String(n).padStart(2,'0');
      due.value = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    // agent sees form only
    $('callbackFormPanel').style.display = isAgent() ? '' : 'none';
    $('callbackListPanel').style.display = (isAdmin() || isTL()) ? '' : 'none';

    renderCallbackList();
  }

  function renderCallbackList() {
    if (!(isAdmin() || isTL())) return;
    let rows = getStoreList('callbacks');
    // TL scope
    if (isTL()) rows = rows.filter(r => r.tlId === STATE.session.tlId);
    // filters
    const typeF = $('cbFilterType')?.value || 'all';
    const tlF = $('cbFilterTL')?.value || 'all';
    const agentF = $('cbFilterAgent')?.value || 'all';
    if (typeF !== 'all') rows = rows.filter(r => r.type === typeF);
    if (tlF !== 'all') rows = rows.filter(r => r.tlId === tlF);
    if (agentF !== 'all') rows = rows.filter(r => String(r.agentEid) === String(agentF));

    // populate TL/agent filter options
    const tlSel = $('cbFilterTL');
    const agSel = $('cbFilterAgent');
    if (tlSel && tlSel.options.length <= 1) {
      const tls = STATE.summary?.teamLeaders || [];
      tlSel.innerHTML = '<option value="all">All TLs</option>' + tls.map(t=>`<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    }
    if (agSel && agSel.options.length <= 1) {
      const ags = (STATE.summary?.agents||[]).filter(a => !isTL() || a.tlId === STATE.session.tlId);
      agSel.innerHTML = '<option value="all">All Agents</option>' + ags.slice(0,500).map(a=>`<option value="${esc(a.eid)}">${esc(a.name)} (${esc(a.eid)})</option>`).join('');
    }

    const now = Date.now();
    $('callbackTableBody').innerHTML = rows.length ? rows.map(r => {
      const dueTs = r.due ? new Date(r.due).getTime() : 0;
      const overdue = dueTs && dueTs < now && r.status !== 'Done';
      return `<tr>
        <td>${esc(fmtDateTime(r.due))}${overdue ? ' <span class="pill bad">Overdue</span>' : ''}</td>
        <td>${esc(r.type||'--')}</td>
        <td>${esc(r.agentName||'--')}</td>
        <td>${esc(r.tlName||'--')}</td>
        <td>${r.customerNumber ? `<a href="tel:${esc(r.customerNumber)}" class="clickable">${esc(r.customerNumber)}</a>` : '--'} ${r.customerName?`<div class="muted" style="font-size:11px">${esc(r.customerName)}</div>`:''}</td>
        <td style="min-width:220px">${esc(r.issue||'--')}</td>
        <td>${esc(r.supervisor||'--')}</td>
        <td>${r.status==='Done'?'<span class="pill good">Done</span>':'<span class="pill warn">Pending</span>'}</td>
        <td>${r.status!=='Done'?`<button class="btn-soft btn-sm" data-cb-done="${esc(r.id)}">Done - Delete</button>`:'--'}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="9" class="empty-cell">No callbacks yet.</td></tr>';

    $$('#callbackTableBody [data-cb-done]').forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.dataset.cbDone;
      const list = getStoreList('callbacks').filter(x=>x.id !== id);
      setStoreList('callbacks', list);
      toast('Callback marked done & removed.', 'good');
      renderCallbackList();
      // backend delete best effort
      const url = backendUrl();
      if (url) { try { await backendPost({action:'del', kind:'cb', id, adminKey: localStorage.getItem('portal_admin_key')||''}); } catch(e) { /* local already removed */ } }
    }));
  }

  function renderObservations() {
    showView('view-observations');
    setActiveNav('observations');
    setPageBg('scan');
    setBreadcrumb([{label: isAdmin()?'CTG & DHK':(STATE.session?.name||'Home'), route:isAdmin()?'overview':null}, {label:'Agent Observation'}]);
    $('obsCoveragePanel').style.display = (isAdmin() || isTL()) ? '' : 'none';
    $('obsList').innerHTML = '<div class="empty-state">Choose an observation type above. Items come from the Excel build (quality/escalation/DKB raw sheets). If you are an agent, only your own failed/invalid items appear.</div>';
    $('obsPanelTitle').textContent = 'Select an observation type';
    $('obsCountPill').textContent = '0 items';
  }

  function renderObsList(type) {
    const labels = {ce:'CE Observation', empathy:'Empathy Fail Call Observation', invalid:'Invalid Complaint Observation', dkb:'DKB Absent Observation'};
    $('obsPanelTitle').textContent = labels[type] || 'Observation';
    $$('.obs-type-card').forEach(b => b.classList.toggle('active', b.dataset.obs === type));

    // Items would come from agent shard details (qualityCalls/escalations/dkb). With PDF bootstrap we have none.
    // Show saved observations and a clear empty state.
    const all = getStoreList('observations').filter(o => o.obsType === type);
    let rows = all;
    if (isAgent()) rows = rows.filter(o => String(o.agentEid) === String(STATE.session.eid));
    if (isTL()) rows = rows.filter(o => o.tlId === STATE.session.tlId);

    $('obsCountPill').textContent = rows.length + ' saved';
    if (!rows.length) {
      $('obsList').innerHTML = `<div class="empty-state">No ${esc(labels[type]||type)} items loaded. When the Excel raw data is built, your failed/invalid items will appear here for observation. You can still save an observation note manually below.</div>
        <div class="obs-item">
          <div class="obs-item-head"><div class="obs-item-title">Manual observation note</div><span class="pill neutral">${esc(labels[type]||type)}</span></div>
          <div class="obs-item-meta">Use this if you need to record an observation before raw rows are loaded.</div>
          <textarea class="field-input textarea" id="obsManualText" placeholder="Write observation..."></textarea>
          <div class="obs-item-actions"><button class="btn-primary btn-sm" id="obsManualSave">Submit</button></div>
        </div>`;
      const btn = $('obsManualSave');
      if (btn) btn.onclick = () => {
        const text = $('obsManualText').value.trim();
        if (!text) { toast('Write an observation first.', 'warn'); return; }
        pushStoreItem('observations', {
          id: uid(), obsType: type, agentEid: STATE.session?.eid||'', agentName: STATE.session?.name||'', tlId: STATE.session?.tlId||'', tlName: STATE.session?.tlName||'',
          itemKey: 'manual', itemLabel: 'Manual note', text, createdAt: new Date().toISOString()
        });
        toast('Observation saved.', 'good');
        renderObsList(type);
      };
      return;
    }

    $('obsList').innerHTML = rows.map(r => `
      <div class="obs-item">
        <div class="obs-item-head">
          <div class="obs-item-title">${esc(r.itemLabel || 'Observation')}</div>
          <span class="pill ${r.text?'good':'warn'}">${r.text?'Observed':'Pending'}</span>
        </div>
        <div class="obs-item-meta">${esc(r.agentName||'')} ${r.agentEid?`(${esc(r.agentEid)})`:''} • ${esc(fmtDateTime(r.createdAt))}</div>
        <textarea class="field-input textarea" data-obs-edit="${esc(r.id)}">${esc(r.text||'')}</textarea>
        <div class="obs-item-actions">
          <button class="btn-soft btn-sm" data-obs-save="${esc(r.id)}">Submit / Update</button>
        </div>
      </div>
    `).join('');
    $$('#obsList [data-obs-save]').forEach(btn => btn.addEventListener('click', () => {
      const id = btn.dataset.obsSave;
      const ta = $(`#obsList [data-obs-edit="${CSS.escape(id)}"]`) || document.querySelector(`[data-obs-edit="${id}"]`);
      const text = ta ? ta.value.trim() : '';
      updateStoreItem('observations', id, { text, updatedAt: new Date().toISOString() });
      toast('Observation saved.', 'good');
      renderObsList(type);
    }));
  }

  function renderRequirements() {
    showView('view-requirements');
    setActiveNav('requirements');
    setPageBg('rain');
    setBreadcrumb([{label: STATE.session?.name || 'Home'}, {label:'Requirement'}]);

    // shift options
    const shiftSel = $('rosterShift');
    const shifts = STATE.config?.rosterShiftOptions || [];
    shiftSel.innerHTML = '<option value="">Select shift</option>' + shifts.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('');

    // supervisors
    const supSel = $('adjSupervisor');
    const sups = STATE.config?.floorSupervisors || [];
    supSel.innerHTML = '<option value="">Select supervisor</option>' + sups.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('');

    // default forDate = tomorrow
    $('rosterForDate').value = addDaysISO(todayISO(), 1);

    // prefill adjustment
    $('adjEid').value = STATE.session?.eid || '';
    $('adjName').value = STATE.session?.name || '';
    $('adjShift').value = '';

    renderRosterHistory();
    renderAdjHistory();
  }

  function renderRosterHistory() {
    const rows = getStoreList('roster_requirements').filter(r => String(r.agentEid) === String(STATE.session?.eid));
    $('rosterHistoryBody').innerHTML = rows.length ? rows.slice(0,20).map(r => `
      <tr><td>${esc(r.forDate||'')}</td><td>${esc(r.shift||'')}</td><td>${esc(fmtDateTime(r.createdAt))}</td><td><span class="pill good">Submitted</span></td></tr>
    `).join('') : '<tr><td colspan="4" class="empty-cell">No submissions yet.</td></tr>';
  }
  function renderAdjHistory() {
    const rows = getStoreList('adjustments').filter(r => String(r.agentEid) === String(STATE.session?.eid));
    $('adjHistoryBody').innerHTML = rows.length ? rows.slice(0,20).map(r => `
      <tr><td>${esc(r.forDate||'')}</td><td>${esc(r.adjustmentType||'')}</td><td>${esc(String(r.minutes??''))}</td><td>${esc(r.fromTo||'')}</td><td>${esc(r.supervisor||'')}</td><td>${esc(fmtDateTime(r.createdAt))}</td></tr>
    `).join('') : '<tr><td colspan="6" class="empty-cell">No submissions yet.</td></tr>';
  }

  function renderRequests() {
    showView('view-requests');
    setActiveNav('requests');
    setPageBg('honey');
    setBreadcrumb([{label:'CTG & DHK', route:'overview', params:{}}, {label:'Requests'}]);
    if (!(isAdmin() || isTL())) { toast('Admin/TL only.', 'warn'); navigate('overview'); return; }
    renderRosterRequests();
    renderAdjRequests();
  }

  function renderRosterRequests() {
    const date = $('reqRosterDate').value || addDaysISO(todayISO(), 1);
    $('reqRosterDate').value = date;
    let rows = getStoreList('roster_requirements').filter(r => r.forDate === date);
    if (isTL()) rows = rows.filter(r => r.tlId === STATE.session.tlId);
    // summary counts
    const counts = {};
    rows.forEach(r => { counts[r.shift] = (counts[r.shift]||0)+1; });
    $('rosterReqSummary').innerHTML = Object.keys(counts).length
      ? Object.entries(counts).map(([k,v])=>`<div class="mini-stat">${esc(k)} <strong>${v}</strong></div>`).join('')
      : '<div class="mini-stat">No submissions for this date.</div>';

    $('rosterReqBody').innerHTML = rows.length ? rows.map(r => `
      <tr><td>${esc(r.agentName||'')}</td><td>${esc(r.agentEid||'')}</td><td>${esc(r.tlName||'')}</td><td>${esc(r.shift||'')}</td><td>${esc(fmtDateTime(r.createdAt))}</td></tr>
    `).join('') : '<tr><td colspan="5" class="empty-cell">No roster submissions found.</td></tr>';

    // missing
    let agents = (STATE.summary?.agents || []);
    if (isTL()) agents = agents.filter(a => a.tlId === STATE.session.tlId);
    const submitted = new Set(rows.map(r => String(r.agentEid)));
    const missing = agents.filter(a => !submitted.has(String(a.eid))).slice(0,200);
    $('rosterMissingList').innerHTML = missing.length ? missing.map(a => `<span class="missing-chip">${esc(a.name)} (${esc(a.eid)})</span>`).join('') : '<span class="muted">No missing agents (or no agent list loaded).</span>';
  }

  function renderAdjRequests() {
    let rows = getStoreList('adjustments');
    if (isTL()) rows = rows.filter(r => r.tlId === STATE.session.tlId);
    const supF = $('adjFilterSupervisor')?.value || 'all';
    const tlF = $('adjFilterTL')?.value || 'all';
    const agentF = $('adjFilterAgent')?.value || 'all';
    if (supF !== 'all') rows = rows.filter(r => r.supervisor === supF);
    if (tlF !== 'all') rows = rows.filter(r => r.tlId === tlF);
    if (agentF !== 'all') rows = rows.filter(r => String(r.agentEid) === String(agentF));

    // fill filters
    const supSel = $('adjFilterSupervisor');
    if (supSel && supSel.options.length <= 1) {
      const sups = STATE.config?.floorSupervisors || [];
      supSel.innerHTML = '<option value="all">All supervisors</option>' + sups.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('');
    }
    const tlSel = $('adjFilterTL');
    if (tlSel && tlSel.options.length <= 1) {
      const tls = STATE.summary?.teamLeaders || [];
      tlSel.innerHTML = '<option value="all">All TLs</option>' + tls.map(t=>`<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    }
    const agSel = $('adjFilterAgent');
    if (agSel && agSel.options.length <= 1) {
      const ags = (STATE.summary?.agents||[]).filter(a => !isTL() || a.tlId === STATE.session.tlId);
      agSel.innerHTML = '<option value="all">All Agents</option>' + ags.slice(0,500).map(a=>`<option value="${esc(a.eid)}">${esc(a.name)} (${esc(a.eid)})</option>`).join('');
    }

    $('adjReqBody').innerHTML = rows.length ? rows.map(r => `
      <tr>
        <td>${esc(r.forDate||'')}</td><td>${esc(r.agentName||'')}</td><td>${esc(r.tlName||'')}</td>
        <td>${esc(r.adjustmentType||'')}</td><td>${esc(r.shift||'')}</td>
        <td>${esc(r.punchIn||'')}</td><td>${esc(r.loginTime||'')}</td><td>${esc(r.punchOut||'')}</td><td>${esc(r.logoutTime||'')}</td>
        <td>${esc(String(r.minutes??''))}</td><td>${esc(r.fromTo||'')}</td><td>${esc(r.supervisor||'')}</td>
      </tr>
    `).join('') : '<tr><td colspan="12" class="empty-cell">No adjustment submissions found.</td></tr>';
  }

  function renderSettings() {
    showView('view-settings');
    setActiveNav('settings');
    setPageBg('honey');
    setBreadcrumb([{label:'CTG & DHK', route:'overview', params:{}}, {label:'Settings'}]);
    $('settingBackendUrl').value = backendUrl();
    $('settingAdminKey').value = localStorage.getItem('portal_admin_key') || '';
  }

  // -------------------- Router render --------------------
  async function renderRoute() {
    await window.APP_READY;
    if (!isLoggedIn()) { showScreen('login'); return; }
    showScreen('app');
    updateShellForRole();

    const r = STATE.route || parseHash();
    const name = r.name || (isAgent() ? 'agent' : 'overview');
    const p = r.params instanceof URLSearchParams ? r.params : new URLSearchParams(r.params || {});
    // sync month/site from params
    if (p.get('m')) STATE.currentMonth = p.get('m');
    if (p.get('site')) STATE.currentSite = p.get('site');
    syncTopbarControls();

    try {
      if (name === 'overview') {
        if (!isAdmin()) { return navigate('agent', {eid: STATE.session.eid}); }
        await renderOverview();
      } else if (name === 'kpi-drill') {
        if (!isAdmin()) { return navigate('agent', {eid: STATE.session.eid}); }
        await renderKpiDrill(p.get('kpi') || 'KPI');
      } else if (name === 'tl') {
        const tlId = p.get('tl') || (isTL() ? STATE.session.tlId : '');
        await renderTLPage(tlId);
      } else if (name === 'agent') {
        const eid = p.get('eid') || (isAgent() ? STATE.session.eid : '');
        await renderAgentPage(eid, p.get('tl') || '');
      } else if (name === 'salary') {
        renderSalary();
      } else if (name === 'callbacks') {
        renderCallbacks();
      } else if (name === 'observations') {
        renderObservations();
      } else if (name === 'requirements') {
        if (!isAgent() && !isAdmin()) { return navigate('overview'); }
        renderRequirements();
      } else if (name === 'requests') {
        renderRequests();
      } else if (name === 'settings') {
        if (!isAdmin()) { return navigate('overview'); }
        renderSettings();
      } else {
        await renderOverview();
      }
    } catch (e) {
      console.error(e);
      toast('Error: ' + e.message, 'bad');
      // fallback
      if (isAdmin()) await renderOverview().catch(()=>{});
    }
  }

  // -------------------- Welcome --------------------
  const WELCOME_QUOTES = [
    { en: "Excellence is not an act, but a habit.", bn: "উৎকর্ষ কোনো কাজ নয়, এটা অভ্যাস।" },
    { en: "Small improvements every day create big results.", bn: "প্রতিদিন ছোট উন্নতিই বড় সাফল্য আনে।" },
    { en: "Your effort today builds tomorrow's success.", bn: "আজকের পরিশ্রমই আগামীর সাফল্য গড়ে।" },
    { en: "Stay focused, stay consistent, stay winning.", bn: "মনোযোগী থাকুন, ধারাবাহিক থাকুন, জিততে থাকুন।" },
    { en: "Quality service creates trust.", bn: "ভালো সার্ভিসই বিশ্বাস তৈরি করে।" }
  ];

  function timeGreeting() {
    const h = new Date().getHours();
    if (h < 12) return { en: "Good morning", bn: "সুপ্রভাত" };
    if (h < 17) return { en: "Good afternoon", bn: "শুভ অপরাহ্ন" };
    if (h < 21) return { en: "Good evening", bn: "শুভ সন্ধ্যা" };
    return { en: "Good night", bn: "শুভ রাত্রি" };
  }

  async function showWelcome() {
    showScreen('welcome');
    const name = STATE.session?.name || 'User';
    const isAg = isAgent();
    const titleTarget = isAg ? `Welcome, ${name.split(' ')[0]}` : `Welcome to ${STATE.config?.officeName || 'Genex Infosys Ltd'}`;
    const typedEl = $('welcomeTyped');
    typedEl.textContent = '';
    // typing effect
    let i = 0;
    const typeTick = () => {
      if (i <= titleTarget.length) {
        typedEl.textContent = titleTarget.slice(0, i);
        i++;
        if (i <= titleTarget.length) setTimeout(typeTick, FX.reduced ? 0 : 45);
      }
    };
    typeTick();

    const g = timeGreeting();
    $('welcomeGreeting').textContent = `${g.en}! ${g.bn}!`;

    // quote rotation
    let qi = Math.floor(Math.random() * WELCOME_QUOTES.length);
    const setQuote = () => {
      const q = WELCOME_QUOTES[qi % WELCOME_QUOTES.length];
      $('welcomeQuote').textContent = `"${q.en}" — ${q.bn}`;
      qi++;
    };
    setQuote();
    const quoteTimer = setInterval(setQuote, 3500);
    $('welcomeScreen').dataset.quoteTimer = String(quoteTimer);

    // stats
    const sum = STATE.summary;
    if (isAg) {
      // try to find agent
      const a = (sum?.agents||[]).find(x => String(x.eid) === String(STATE.session.eid));
      $('wstatScore').textContent = a?.finalPct != null ? fmtPct(a.finalPct,1) : (a?.finalScore != null ? fmtScore(a.finalScore) : '--');
      $('wstatRank').textContent = a?.category || '--';
      $('wstatSite').textContent = (STATE.config?.site || 'CTG & DHK');
      // avatar
      const av = $('welcomeAvatar');
      av.classList.add('show');
      if (a?.photoThumb) {
        av.innerHTML = `<img src="${esc(a.photoThumb)}" alt="${esc(name)}" onerror="this.parentElement.textContent='${esc(getInitials(name))}'">`;
      } else {
        av.textContent = getInitials(name);
      }
      $('welcomeLogo').style.display = 'none';
      // empire bar
      const pct = a?.finalPct || (a?.finalScore ? a.finalScore/4*100 : 50);
      requestAnimationFrame(()=>{ $('empireBarFill').style.width = Math.max(5, Math.min(100, pct)) + '%'; });
    } else if (isTL()) {
      const tl = (sum?.teamLeaders||[]).find(t => t.id === STATE.session.tlId);
      $('wstatScore').textContent = tl?.avgFinalPct != null ? fmtPct(tl.avgFinalPct,1) : (tl?.finalPct != null ? fmtPct(tl.finalPct,1) : '--');
      $('wstatRank').textContent = tl?.category || '--';
      $('wstatSite').textContent = STATE.config?.site || 'CTG & DHK';
      $('welcomeAvatar').classList.remove('show');
      $('welcomeLogo').style.display = '';
      const pct = tl?.avgFinalPct || tl?.finalPct || 50;
      requestAnimationFrame(()=>{ $('empireBarFill').style.width = Math.max(5, Math.min(100, pct)) + '%'; });
    } else {
      // admin
      $('wstatScore').textContent = sum?.office?.avgFinalPct != null ? fmtPct(sum.office.avgFinalPct,1) : '--';
      $('wstatRank').textContent = (sum?.office?.tlCount ?? '--') + ' TLs';
      $('wstatSite').textContent = STATE.config?.site || 'CTG & DHK';
      $('welcomeAvatar').classList.remove('show');
      $('welcomeLogo').style.display = '';
      const pct = sum?.office?.avgFinalPct || 50;
      requestAnimationFrame(()=>{ $('empireBarFill').style.width = Math.max(5, Math.min(100, pct)) + '%'; });
    }
  }

  function endWelcomeAndEnter() {
    const t = $('welcomeScreen').dataset.quoteTimer;
    if (t) clearInterval(Number(t));
    FX.stopWarp();
    // go to default route
    const hash = location.hash;
    if (hash && hash.includes('v=')) {
      STATE.route = parseHash();
      showScreen('app');
      renderRoute();
    } else {
      if (isAgent()) navigate('agent', {eid: STATE.session.eid});
      else if (isTL()) navigate('tl', {tl: STATE.session.tlId});
      else navigate('overview');
    }
  }

  // -------------------- Event wiring --------------------
  function wireEvents() {
    // Login
    $('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = $('loginUsername').value.trim();
      const password = $('loginPassword').value;
      const err = $('loginError');
      err.classList.remove('show'); err.textContent = '';
      if (!username || !password) { err.textContent = 'Username and password are required.'; err.classList.add('show'); return; }
      const btn = $('loginBtn');
      btn.disabled = true; btn.querySelector('span').textContent = 'Signing in...';
      try {
        await login(username, password);
        // clear sensitive field
        $('loginPassword').value = '';
        await loadSummary().catch(()=>{});
        await showWelcome();
      } catch (ex) {
        err.textContent = ex.message || 'Login failed.';
        err.classList.add('show');
      } finally {
        btn.disabled = false; btn.querySelector('span').textContent = 'Log in';
      }
    });

    // password toggle
    $('pwToggle').addEventListener('click', () => {
      const inp = $('loginPassword');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      $('pwToggle').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });

    // Welcome
    $('enterAppBtn').addEventListener('click', endWelcomeAndEnter);
    $('skipWelcomeBtn').addEventListener('click', endWelcomeAndEnter);

    // Logout
    $('logoutBtn').addEventListener('click', logout);

    // Sidebar
    $('mobileMenuBtn').addEventListener('click', openSidebar);
    $('sidebarClose').addEventListener('click', closeSidebar);
    $('sidebarBackdrop').addEventListener('click', closeSidebar);

    // Back buttons
    $('kpiDrillBack').addEventListener('click', () => navigate('overview'));
    $('tlBackBtn').addEventListener('click', () => navigate('overview'));
    $('agentBackBtn').addEventListener('click', () => {
      const tlId = STATE.route?.params?.get?.('tl') || (isTL() ? STATE.session?.tlId : '');
      if (tlId && (isAdmin() || isTL())) navigate('tl', {tl: tlId});
      else if (isAdmin()) navigate('overview');
      else navigate('agent', {eid: STATE.session?.eid});
    });

    // Theme
    $('themeToggle').addEventListener('click', () => {
      document.body.classList.toggle('light');
      localStorage.setItem('portal_theme', document.body.classList.contains('light') ? 'light' : 'dark');
      // redraw donut if visible
      if (STATE.summary) renderGradeDistribution(STATE.summary.office?.gradeDistribution || {});
    });

    // Month/site
    $('monthSelect').addEventListener('change', (e) => { STATE.currentMonth = e.target.value; renderRoute(); });
    $('siteSelect').addEventListener('change', (e) => { STATE.currentSite = e.target.value; renderRoute(); });

    // Global search
    $('globalSearch').addEventListener('input', debounce((e) => {
      const q = norm(e.target.value);
      const dd = $('searchDropdown');
      if (!q) { dd.classList.remove('show'); dd.innerHTML=''; return; }
      const hits = STATE.searchIndex.filter(x => norm(x.label).includes(q) || norm(x.meta).includes(q)).slice(0,12);
      if (!hits.length) { dd.innerHTML = '<div class="search-item"><div class="search-item-meta">No results</div></div>'; dd.classList.add('show'); return; }
      dd.innerHTML = hits.map(h => `
        <div class="search-item" data-stype="${esc(h.type)}" data-eid="${esc(h.eid||'')}" data-tl="${esc(h.tlId||'')}">
          <div class="search-item-name">${esc(h.label)}</div>
          <div class="search-item-meta">${esc(h.meta)}</div>
        </div>
      `).join('');
      dd.classList.add('show');
      $$('#searchDropdown .search-item[data-stype]').forEach(el => el.addEventListener('click', () => {
        dd.classList.remove('show');
        $('globalSearch').value = '';
        if (el.dataset.stype === 'agent') navigate('agent', {eid: el.dataset.eid, tl: el.dataset.tl});
        else navigate('tl', {tl: el.dataset.tl});
      }));
    }, 200));
    document.addEventListener('click', (e) => {
      if (!$('topbarSearchWrap').contains(e.target)) $('searchDropdown').classList.remove('show');
    });

    // TL table filter
    $('tlSearchInput').addEventListener('input', debounce(() => {
      if (STATE.summary) renderTLTable(STATE.summary.teamLeaders || []);
    }, 200));

    // Export TL table
    $('exportTLBtn').addEventListener('click', () => {
      const rows = (STATE.summary?.teamLeaders||[]).map(t => ({
        team_leader: t.name, line_manager: t.lineManager, process: t.process, status: t.status,
        agents: t.agentCount, final_pct: t.avgFinalPct ?? t.finalPct, category: t.category, rank: t.rank
      }));
      downloadCSV('team_leaders.csv', rows);
    });

    // Refresh
    $('refreshDataBtn').addEventListener('click', async () => {
      STATE.summary = null; STATE.tlCache.clear(); STATE.agentCache.clear();
      toast('Reloading data...', 'info');
      await loadSummary().catch(e=>toast(e.message,'bad'));
      await renderRoute();
      toast('Data refreshed.', 'good');
    });

    // Callback form
    const cbTypeRadios = $$('input[name="cbType"]');
    cbTypeRadios.forEach(r => r.addEventListener('change', () => {
      const v = document.querySelector('input[name="cbType"]:checked')?.value;
      $('cbSupervisorField').style.display = v === 'Supervisor Callback' ? '' : 'none';
    }));
    $('callbackForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const issue = $('cbIssue').value.trim();
      if (!issue) { toast('Issue is required.', 'warn'); return; }
      const type = document.querySelector('input[name="cbType"]:checked')?.value || '24 Hours Callback';
      const payload = {
        id: uid(), kind:'cb',
        type,
        agentEid: STATE.session?.eid || '',
        agentName: STATE.session?.name || '',
        tlId: STATE.session?.tlId || '',
        tlName: STATE.session?.tlName || '',
        customerNumber: $('cbCustomerNumber').value.trim(),
        customerName: $('cbCustomerName').value.trim(),
        issue,
        due: $('cbDue').value || '',
        supervisor: type === 'Supervisor Callback' ? $('cbSupervisor').value : '',
        notes: $('cbNotes').value.trim(),
        status: 'Pending',
        createdAt: new Date().toISOString()
      };
      pushStoreItem('callbacks', payload);
      // backend best-effort
      try { if (backendUrl()) await backendPost({action:'add', ...payload}); toast('Callback saved (synced).', 'good'); }
      catch(err) { toast('Saved locally (backend not connected).', 'warn'); }
      $('callbackForm').reset();
      $('cbSupervisorField').style.display = 'none';
      // reset due
      const d = new Date(Date.now() + 24*60*60*1000); const pad=n=>String(n).padStart(2,'0');
      $('cbDue').value = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    });

    // Observation type cards
    $$('.obs-type-card').forEach(btn => btn.addEventListener('click', () => renderObsList(btn.dataset.obs)));

    // Requirement tiles
    $('tileRoster').addEventListener('click', () => { $('rosterPanel').style.display=''; $('adjustmentPanel').style.display='none'; $('rosterPanel').scrollIntoView({behavior:'smooth',block:'start'}); });
    $('tileAdjustment').addEventListener('click', () => { $('adjustmentPanel').style.display=''; $('rosterPanel').style.display='none'; $('adjustmentPanel').scrollIntoView({behavior:'smooth',block:'start'}); });
    $('closeRosterPanel').addEventListener('click', () => $('rosterPanel').style.display='none');
    $('closeAdjustmentPanel').addEventListener('click', () => $('adjustmentPanel').style.display='none');

    // Roster form
    $('rosterForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const forDate = $('rosterForDate').value;
      const shift = $('rosterShift').value;
      if (!forDate || !shift) { toast('Date and shift are required.', 'warn'); return; }
      // one per agent per day - update if exists
      const list = getStoreList('roster_requirements');
      const idx = list.findIndex(r => String(r.agentEid) === String(STATE.session?.eid) && r.forDate === forDate);
      const item = {
        id: idx >= 0 ? list[idx].id : uid(), kind:'ro',
        agentEid: STATE.session?.eid||'', agentName: STATE.session?.name||'',
        tlId: STATE.session?.tlId||'', tlName: STATE.session?.tlName||'',
        forDate, shift, createdAt: new Date().toISOString(), status:'Submitted'
      };
      if (idx >= 0) { list[idx] = item; setStoreList('roster_requirements', list); }
      else pushStoreItem('roster_requirements', item);
      try { if (backendUrl()) await backendPost({action:'add', ...item}); toast('Roster requirement saved (synced).', 'good'); }
      catch(err) { toast('Saved locally (backend not connected).', 'warn'); }
      renderRosterHistory();
      // hide banner if for tomorrow
      const tomorrow = addDaysISO(todayISO(), 1);
      if (forDate === tomorrow) $('agentRosterBanner').style.display = 'none';
    });

    // Adjustment form
    $('adjustmentForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const adjType = $('adjType').value;
      const supervisor = $('adjSupervisor').value;
      if (!adjType || !supervisor) { toast('Adjustment type and Floor Supervisor are required.', 'warn'); return; }
      const dateSel = $('adjDate').value;
      const dateMap = { 'today': todayISO(), 'today-1': addDaysISO(todayISO(), -1), 'today-2': addDaysISO(todayISO(), -2) };
      const forDate = dateMap[dateSel] || todayISO();
      const item = {
        id: uid(), kind:'adj',
        agentEid: STATE.session?.eid||'', agentName: STATE.session?.name||'',
        tlId: STATE.session?.tlId||'', tlName: STATE.session?.tlName||'',
        forDate, adjustmentType: adjType,
        shift: $('adjShift').value.trim(),
        punchIn: $('adjPunchIn').value, loginTime: $('adjLogin').value,
        punchOut: $('adjPunchOut').value, logoutTime: $('adjLogout').value,
        minutes: $('adjMinutes').value, fromTo: $('adjFromTo').value.trim(),
        supervisor, createdAt: new Date().toISOString()
      };
      pushStoreItem('adjustments', item);
      try { if (backendUrl()) await backendPost({action:'add', ...item}); toast('Adjustment submitted (synced).', 'good'); }
      catch(err) { toast('Saved locally (backend not connected).', 'warn'); }
      $('adjustmentForm').reset();
      $('adjEid').value = STATE.session?.eid || '';
      $('adjName').value = STATE.session?.name || '';
      renderAdjHistory();
    });

    // Auto-calc adjustment minutes
    function calcAdjMinutes() {
      const type = $('adjType').value;
      const punchIn = $('adjPunchIn').value;
      const login = $('adjLogin').value;
      const punchOut = $('adjPunchOut').value;
      const logout = $('adjLogout').value;
      const parse = (t) => { if(!t) return null; const [h,m]=t.split(':').map(Number); return h*60+m; };
      const diff = (a,b) => { if(a==null||b==null) return null; let d=b-a; if(d<0) d+=24*60; return d; }; // across midnight
      let mins = null; let fromTo = '';
      if (type === 'Only Login Adjustment' || type === 'Login Adherence + Lag Adjustment' || type === 'Only Lag Adjustment') {
        mins = diff(parse(punchIn), parse(login));
        if (punchIn && login) fromTo = `${punchIn} - ${login}`;
      }
      if (type === 'Only Logout Adjustment' || type === 'Logout Adjustment + Lag Adjustment') {
        const m2 = diff(parse(logout), parse(punchOut));
        if (m2 != null) mins = (mins==null?0:mins) + m2;
        if (logout && punchOut) fromTo = fromTo ? (fromTo + ' / ' + `${logout} - ${punchOut}`) : `${logout} - ${punchOut}`;
      }
      if (mins != null && !$('adjMinutes').dataset.manual) $('adjMinutes').value = String(mins);
      if (fromTo && !$('adjFromTo').dataset.manual) $('adjFromTo').value = fromTo;
    }
    ['adjType','adjPunchIn','adjLogin','adjPunchOut','adjLogout'].forEach(id => $(id).addEventListener('change', () => { $('adjMinutes').dataset.manual=''; $('adjFromTo').dataset.manual=''; calcAdjMinutes(); }));
    $('adjMinutes').addEventListener('input', () => $('adjMinutes').dataset.manual='1');
    $('adjFromTo').addEventListener('input', () => $('adjFromTo').dataset.manual='1');

    // Banner
    $('goRosterFromBanner').addEventListener('click', () => { navigate('requirements'); setTimeout(()=>{ $('rosterPanel').style.display=''; $('rosterPanel').scrollIntoView({behavior:'smooth'}); }, 200); });

    // Requests tabs
    $$('.tab-btn[data-tab]').forEach(btn => btn.addEventListener('click', () => {
      $$('.tab-btn').forEach(b=>b.classList.remove('active'));
      $$('.tab-panel').forEach(p=>p.classList.remove('active'));
      btn.classList.add('active');
      $(btn.dataset.tab).classList.add('active');
    }));
    $('reqRosterDate').addEventListener('change', renderRosterRequests);
    ['adjFilterDate','adjFilterSupervisor','adjFilterTL','adjFilterAgent'].forEach(id => { const el=$(id); if(el) el.addEventListener('change', renderAdjRequests); });

    // Exports
    $('exportRosterReqBtn').addEventListener('click', () => {
      const date = $('reqRosterDate').value || addDaysISO(todayISO(),1);
      const rows = getStoreList('roster_requirements').filter(r=>r.forDate===date).map(r=>({date:r.forDate,agent:r.agentName,eid:r.agentEid,tl:r.tlName,shift:r.shift,submitted_at:r.createdAt}));
      downloadCSV(`roster_${date}.csv`, rows);
    });
    $('exportAdjBtn').addEventListener('click', () => {
      const rows = getStoreList('adjustments').map(r=>({date:r.forDate,agent:r.agentName,eid:r.agentEid,tl:r.tlName,type:r.adjustmentType,shift:r.shift,punch_in:r.punchIn,login:r.loginTime,punch_out:r.punchOut,logout:r.logoutTime,minutes:r.minutes,from_to:r.fromTo,supervisor:r.supervisor,submitted_at:r.createdAt}));
      downloadCSV('adjustments.csv', rows);
    });

    // Settings
    $('saveSettingsBtn').addEventListener('click', () => {
      const url = $('settingBackendUrl').value.trim();
      localStorage.setItem('portal_backend_url', url);
      localStorage.setItem('portal_admin_key', $('settingAdminKey').value);
      STATE.config.backendUrl = url;
      $('settingsHint').textContent = 'Saved in this browser.';
      toast('Settings saved.', 'good');
    });
    $('testConnectionBtn').addEventListener('click', async () => {
      const url = $('settingBackendUrl').value.trim();
      $('connectionStatusText').textContent = 'Testing...';
      try {
        const res = await fetch(url, { method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'}, body: JSON.stringify({action:'list', kind:'cb', limit:1, adminKey: $('settingAdminKey').value || ''}) });
        const text = await res.text();
        let data; try{ data = JSON.parse(text); } catch { throw new Error('Invalid JSON response. Check /exec URL.'); }
        if (data.ok) { $('connectionStatusText').textContent = 'Connected OK. Backend responded.'; toast('Connection OK.', 'good'); }
        else { $('connectionStatusText').textContent = 'Connected but error: ' + (data.error || 'Unknown'); toast('Backend error: ' + (data.error||'Unknown'), 'warn'); }
      } catch (e) {
        $('connectionStatusText').textContent = 'Failed: ' + e.message;
        toast('Connection failed. If "Failed to fetch": deploy as Web App (Anyone) and use /exec URL.', 'bad');
      }
    });

    // Update modal
    $('updateDataBtn').addEventListener('click', () => { $('updateModal').classList.add('show'); $('updateModal').setAttribute('aria-hidden','false'); });
    $('updateModalClose').addEventListener('click', closeUpdateModal);
    $('updateModalBackdrop').addEventListener('click', closeUpdateModal);
    $('clearUpdateBtn').addEventListener('click', () => { $('updateExcelFile').value=''; $('updateExcelPassword').value=''; $('updateGithubToken').value=''; $('updateLog').textContent=''; });
    $('runUpdateBtn').addEventListener('click', runBrowserUpdate);

    // Info modal
    $('infoModalClose').addEventListener('click', () => $('infoModal').classList.remove('show'));
    $('infoModalBackdrop').addEventListener('click', () => $('infoModal').classList.remove('show'));

    // Agent detail close
    $('agentDetailClose').addEventListener('click', () => { $('agentDetailBody').innerHTML = '<div class="empty-state">Select a KPI card to see details.</div>'; $('agentDetailTitle').textContent='Detail'; });

    // Hash initial route handled in init
  }

  function closeUpdateModal() { $('updateModal').classList.remove('show'); $('updateModal').setAttribute('aria-hidden','true'); }

  // -------------------- Browser update (stub with clear instructions) --------------------
  async function runBrowserUpdate() {
    // Full in-browser Excel->shards->GitHub publish is implemented as an advanced flow.
    // Here we provide the safe, honest version: validate inputs and give clear next steps.
    const file = $('updateExcelFile').files[0];
    const pw = $('updateExcelPassword').value;
    const log = $('updateLog');
    const prog = $('updateProgressWrap');
    const fill = $('updateProgressFill');
    const ptext = $('updateProgressText');
    prog.style.display = '';
    const append = (m) => { log.textContent += m + '\n'; log.scrollTop = log.scrollHeight; };
    log.textContent = '';
    fill.style.width = '5%';
    ptext.textContent = 'Checking inputs...';
    append('Update started: ' + new Date().toLocaleString());

    if (!file) { append('ERROR: Please select an Excel file (.xlsx).'); ptext.textContent='Missing file.'; return; }
    append('File: ' + file.name + ' (' + Math.round(file.size/1024) + ' KB)');
    if (!pw) { append('ERROR: Please enter the Excel password.'); ptext.textContent='Missing password.'; return; }
    append('Password: (provided, not stored)');

    // The full browser-side build requires the Excel parsing worker (vendor/xlsx or SheetJS) and the GitHub Git Data API commit.
    // We ship the updater.js hook and worker placeholder. For real use, run scripts/build_data.py locally or via GitHub Actions.
    fill.style.width = '20%';
    ptext.textContent = 'Browser-side parsing module...';
    append('');
    append('NOTE (honest): Full in-browser Excel decrypt+parse+shard+GitHub-commit is prepared in updater.js/worker,');
    append('but this environment build ships the Python pipeline as the verified path.');
    append('');
    append('Recommended (verified) update path:');
    append('  1) Put the Excel file in your computer (do not commit it).');
    append('  2) Run: python scripts/build_data.py --input "YOUR.xlsx" --password "YOUR_PASSWORD" --photos photos_source --out public/data');
    append('  3) Run: python scripts/build_data.py --inspect --input "YOUR.xlsx" --password "YOUR_PASSWORD" > data_inspect.json (optional)');
    append('  4) Upload the generated public/data folder to GitHub (replace old data).');
    append('  5) Hard refresh (Ctrl+F5).');
    append('');
    append('Admin in-browser update: use the "Update Data" button after the updater worker bundle is configured (see README).');
    fill.style.width = '100%';
    ptext.textContent = 'See log for the verified update steps.';
    toast('Use the Python build script for a verified update (see log).', 'warn', 5000);
  }

  // -------------------- Init --------------------
  async function init() {
    // Theme
    const savedTheme = localStorage.getItem('portal_theme');
    if (savedTheme === 'light') document.body.classList.add('light');

    wireEvents();
    await window.APP_READY;
    STATE.config = window.APP_CONFIG || STATE.config;
    STATE.users = window.APP_USERS || STATE.users;

    // Load summary early (for search/login agent lookup)
    try {
      await loadSummary();
      // populate month select
      const ms = $('monthSelect');
      if (ms && STATE.summary?.month) {
        const m = STATE.summary.month;
        const label = monthLabel(m);
        ms.innerHTML = `<option value="${esc(m)}">${esc(label)}</option>`;
        STATE.currentMonth = m;
      }
      $('footerYear').textContent = String(new Date().getFullYear());
    } catch (e) {
      console.warn('Summary load failed:', e);
      $('footerYear').textContent = String(new Date().getFullYear());
    }

    // Restore session
    const session = loadSession();
    if (session) {
      STATE.session = session;
      // If hash exists, go there; else welcome
      await showWelcome();
      // auto-enter after a short moment? No, let user click Enter (spec says Enter/Skip)
    } else {
      showScreen('login');
    }

    // Service worker
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(err => console.warn('SW register failed:', err));
      });
    }
  }

  function monthLabel(ym) {
    // ym = 2026-11
    const [y,m] = String(ym).split('-').map(Number);
    const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    if (!y || !m) return ym;
    return `${names[m-1]} ${y}`;
  }

  // Start
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();
