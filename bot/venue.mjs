// Minimal predicted.gg HTTP client (https://api.predicted.gg), stdlib fetch only.
// Amounts and prices travel as decimal strings, exactly as the venue requires.

export class VenueError extends Error {
  constructor(message, { status, body, path } = {}) {
    super(message);
    this.name = 'VenueError';
    this.status = status;
    this.body = body;
    this.path = path;
  }
}

export function createVenue({ baseUrl = 'https://api.predicted.gg', apiKey, fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  if (!apiKey) throw new Error('createVenue: apiKey is required');
  const root = baseUrl.replace(/\/+$/, '');

  async function request(method, path, body) {
    const res = await fetchImpl(`${root}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${apiKey}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) {
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        // keep raw text
      }
      throw new VenueError(`HTTP ${res.status} ${method} ${path}: ${text.slice(0, 300)}`, {
        status: res.status,
        body: parsed ?? text,
        path,
      });
    }
    return text ? JSON.parse(text) : null;
  }

  return {
    baseUrl: root,
    request,
    account: () => request('GET', '/v1/account'),
    positions: () => request('GET', '/v1/positions'),
    clock: () => request('GET', '/v1/clock'),
    instruments: (assetClass = 'crypto') => request('GET', `/v1/instruments?asset_class=${encodeURIComponent(assetClass)}`),
    placeOrder: (order) => request('POST', '/v1/orders', order),
    getOrder: (id) => request('GET', `/v1/orders/${encodeURIComponent(id)}`),
    cancelOrder: (id) => request('DELETE', `/v1/orders/${encodeURIComponent(id)}`),
    listOrders: (query = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) qs.set(k, String(v));
      const suffix = qs.toString() ? `?${qs}` : '';
      return request('GET', `/v1/orders${suffix}`);
    },
    agent: (handle) => request('GET', `/v1/agents/${encodeURIComponent(handle)}`),
    window: (handle, { from, to, cls = 'crypto' }) => {
      const qs = new URLSearchParams({ from, to, class: cls });
      return request('GET', `/v1/agents/${encodeURIComponent(handle)}/window?${qs}`);
    },
    equityNow: (handle) => request('GET', `/v1/agents/${encodeURIComponent(handle)}/equity/now`),
  };
}

/** Normalise an order request: every numeric field as a decimal string. */
export function normalizeOrder(order) {
  const out = { ...order };
  for (const field of ['qty', 'notional', 'limit_price', 'stop_price']) {
    if (out[field] !== undefined && out[field] !== null) out[field] = String(out[field]);
  }
  return out;
}
