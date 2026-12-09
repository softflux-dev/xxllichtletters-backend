const fs = require("fs");
const path = require("path");

const INGEST_URL = "http://127.0.0.1:7710/ingest/0a8cef53-e0b1-4d15-aabd-8e84d25e6095";
const LOG_FILE = path.join(__dirname, "..", "debug-a845c5.log");
const DEBUG_SESSION = "a845c5";
const ENABLE_DEBUG_INGEST = false;

const maskPii = (value) => {
  if (typeof value === "string") {
    return value.replace(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
      "[redacted-email]"
    );
  }
  if (Array.isArray(value)) return value.map(maskPii);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = maskPii(v);
    return out;
  }
  return value;
};

/**
 * Sends debug payload to Cursor ingest and appends the same line to debug-a845c5.log
 * so logs exist even when the local ingest server is not running.
 */
function debugIngest(payload) {
  if (!ENABLE_DEBUG_INGEST) return;
  const body = { sessionId: DEBUG_SESSION, ...payload, timestamp: Date.now() };
  const safeBody = maskPii(body);
  // Universal runtime visibility: this appears in Heroku logs.
  console.log(`[DBG] ${JSON.stringify(safeBody)}`);
  // Some Node runtimes in deployment do not expose global fetch.
  if (typeof fetch === "function") {
    fetch(INGEST_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Debug-Session-Id": DEBUG_SESSION },
      body: JSON.stringify(body),
    }).catch(() => {});
  }
  try {
    fs.appendFileSync(LOG_FILE, JSON.stringify(safeBody) + "\n");
  } catch (_) {
    /* ignore */
  }
}

module.exports = { debugIngest };
