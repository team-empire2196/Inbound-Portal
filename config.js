/**
 * config.js - loads config.json and users.json, exposes window.APP_CONFIG / window.APP_USERS.
 * Keeps defaults so the portal works even if fetch fails in file:// previews.
 */
(function () {
  const DEFAULT_CONFIG = {
    officeName: "Genex Infosys Ltd",
    site: "CTG & DHK",
    sites: ["CTG", "DHK"],
    brand: { navy: "#0b1f3a", gold: "#d4a017" },
    admin: { user: "admin" },
    backendUrl: "",
    salaryRates: {
      basicPerHour: { Premium: 57, Mass: 50 },
      kpiBonusPerHour: { "A+": 10, "A": 10, "B": 8, "C": 5, "D": 0 },
      breakPercent: 11.5
    },
    rosterShiftOptions: ["07:00-16:00","08:00-17:00","09:00-17:00","12:00-21:00","14:00-23:00","15:00-23:00","16:00-23:00","17:00-23:00","18:00-00:00","Night (21:00-07:00)","DayOff"],
    floorSupervisors: ["Supervisor 1","Supervisor 2","Supervisor 3"],
    dataVersion: "2026-11-pdf-bootstrap",
    github: { owner:"", repo:"", branch:"main", dataPath:"public/data" }
  };

  // Default users (demo). Passwords: admin / Admin@123, agents / Agent@123
  // Hashes are SHA-256 hex. Replace via scripts/make_users.py for real use.
  const DEFAULT_USERS = {
    admin: { user: "admin", passwordHash: "" }, // filled at load from users.json
    agentCommonPasswordHash: "",
    individualPasswords: {},
    teamLeaders: {}
  };

  window.APP_CONFIG = Object.assign({}, DEFAULT_CONFIG);
  window.APP_USERS = Object.assign({}, DEFAULT_USERS);
  window.APP_READY = (async function initConfig() {
    try {
      const [cfgRes, usersRes] = await Promise.all([
        fetch('config.json', { cache: 'no-store' }),
        fetch('users.json', { cache: 'no-store' })
      ]);
      if (cfgRes.ok) {
        const cfg = await cfgRes.json();
        window.APP_CONFIG = Object.assign({}, DEFAULT_CONFIG, cfg);
      }
      if (usersRes.ok) {
        const u = await usersRes.json();
        window.APP_USERS = Object.assign({}, DEFAULT_USERS, u);
      }
    } catch (e) {
      console.warn('Config load fallback:', e.message);
    }
    // Local overrides (per-browser settings)
    try {
      const localBackend = localStorage.getItem('portal_backend_url');
      if (localBackend) window.APP_CONFIG.backendUrl = localBackend;
      const localGh = localStorage.getItem('portal_github');
      if (localGh) window.APP_CONFIG.github = Object.assign({}, window.APP_CONFIG.github, JSON.parse(localGh));
    } catch (e) {}
    window.dispatchEvent(new CustomEvent('app-config-ready'));
    return { config: window.APP_CONFIG, users: window.APP_USERS };
  })();
})();
