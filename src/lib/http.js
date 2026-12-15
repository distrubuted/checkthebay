// Small fetch wrapper: timeout, a descriptive User-Agent (NWS requires one),
// and one retry for transient upstream failures.

const DEFAULT_TIMEOUT_MS = 15_000;
const USER_AGENT =
  process.env.HTTP_USER_AGENT ||
  "CheckTheBay/2.0 (+https://didyoucheckthebay.com)";

export class HttpError extends Error {
  constructor(url, status, body) {
    super(`HTTP ${status} from ${new URL(url).host}`);
    this.status = status;
    this.url = url;
    this.body = body;
  }
}

function isRetryable(err) {
  if (err instanceof HttpError) return err.status >= 500 || err.status === 429;
  return true; // network error / timeout
}

async function request(url, { timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}, method = "GET" } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: { "User-Agent": USER_AGENT, ...headers },
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new HttpError(url, res.status, body.slice(0, 500));
    }
    return res;
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error(`Timeout after ${timeoutMs}ms fetching ${new URL(url).host}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function withRetry(fn, retries = 1) {
  try {
    return await fn();
  } catch (err) {
    if (retries > 0 && isRetryable(err)) {
      await new Promise((r) => setTimeout(r, 750));
      return withRetry(fn, retries - 1);
    }
    throw err;
  }
}

export function fetchJson(url, opts = {}) {
  return withRetry(async () => {
    const res = await request(url, {
      ...opts,
      headers: { Accept: "application/geo+json, application/json", ...(opts.headers || {}) },
    });
    return res.json();
  });
}

export function fetchText(url, opts = {}) {
  return withRetry(async () => (await request(url, opts)).text());
}

export function fetchHead(url, opts = {}) {
  return withRetry(() => request(url, { ...opts, method: "HEAD" }));
}
