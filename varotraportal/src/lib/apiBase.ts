const PRODUCTION_API_BASE = (
  import.meta.env.VITE_PORTAL_API_BASE_URL ||
  import.meta.env.VITE_LICENSE_API_BASE_URL ||
  'https://api.varotra.site'
).replace(/\/+$/, '');

export const API_BASE = import.meta.env.DEV ? '' : PRODUCTION_API_BASE;
