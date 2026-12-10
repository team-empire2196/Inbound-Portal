/**
 * forms.js - backend/form helpers.
 * Main form logic lives in app.js; this file keeps shared helpers available
 * and avoids missing-script errors in the flat deploy.
 */
window.PortalForms = window.PortalForms || {
  version: '1.0',
  backendUrl() { return (localStorage.getItem('portal_backend_url') || (window.APP_CONFIG && window.APP_CONFIG.backendUrl) || '').trim(); }
};
