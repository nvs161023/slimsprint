// Production pilot: server enforces entitlement; publish only after pilot release review.
// No staging fallback; do not activate from a preview or a different origin.
const SLIMSPRINT_PROD_ACCOUNT_ENABLED = true;
window.SLIMSPRINT_ACCOUNT_API = SLIMSPRINT_PROD_ACCOUNT_ENABLED && location.origin === 'https://slimsprint.ru' ? 'https://api.slimsprint.ru' : '';
