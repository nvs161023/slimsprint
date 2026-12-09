// Production release candidate. Keep disabled until the release checklist passes.
// No staging fallback; do not activate from a preview or a different origin.
const SLIMSPRINT_PROD_ACCOUNT_ENABLED = false;
window.SLIMSPRINT_ACCOUNT_API = SLIMSPRINT_PROD_ACCOUNT_ENABLED && location.origin === 'https://slimsprint.ru' ? 'https://api.slimsprint.ru' : '';
