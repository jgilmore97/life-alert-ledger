/**
 * Life Alert Fantasy — trade ledger endpoint.
 *
 *   POST   /trade                  file a trade                (league password)
 *   GET    /trades                 read the ledger             (open)
 *   GET    /health                 liveness                    (open)
 *
 *   PUT    /trade/:id              correct a filed trade       (commissioner password)
 *   DELETE /trade/:id              take a trade off the record (commissioner password)
 *   GET    /commish/log            every correction            (commissioner password)
 *   POST   /commish/restore/:cid   put back what one replaced  (commissioner password)
 *   POST   /commish/resolve/:id    settle a condition, or reopen it (commissioner password)
 *
 * Anyone can read the trades; nothing changes them without a password. Both passwords
 * are checked HERE, on every request that needs one. The form asks for a password at the
 * moment something is locked in and doesn't keep it. Every correction
 * writes the row it replaced to `corrections`, so nothing the commissioner does is
 * unrecoverable.
 */

const JSON_HEADERS = { "Content-Type": "application/json" };
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const TRADE_PATH = new RegExp(`^/trade/(${UUID})$`);
const RESTORE_PATH = new RegExp(`^/commish/restore/(${UUID})$`);
const RESOLVE_PATH = new RegExp(`^/commish/resolve/(${UUID})$`);

function cors(env, origin) {
  const allowed = (env.ALLOWED_ORIGINS || "*").split(",").map(s => s.trim());
  const value = allowed.includes("*")
    ? "*"
    : (allowed.includes(origin) ? origin : allowed[0] || "null");
  return {
    "Access-Control-Allow-Origin": value,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-League-Password, X-Commish-Password",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function reply(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...headers },
  });
}

/** Constant-time-ish compare so the check doesn't leak length by timing. */
function passwordOk(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string") return false;
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/** Reject anything that isn't a plausible trade record before it reaches D1. */
function validate(r) {
  if (!r || typeof r !== "object") return "Body must be a trade record.";
  if (!r.side_a || !r.side_b) return "Both sides are required.";
  if (!r.side_a.manager_id || !r.side_b.manager_id) return "Both managers are required.";
  if (r.side_a.manager_id === r.side_b.manager_id) return "A manager cannot trade with themselves.";
  const faabOk = list => (list || []).every(f =>
    Number.isInteger(Number(f.year)) && Number.isInteger(Number(f.amount)) && Number(f.amount) > 0 && Number(f.amount) <= 10000);
  if (![r.side_a, r.side_b].every(s => faabOk(s.faab))) return "FAAB is a whole-dollar amount for a season.";
  const assets = s => (s.players || []).length + (s.picks || []).length + (s.faab || []).length;
  if (assets(r.side_a) + assets(r.side_b) === 0) return "A trade needs at least one player, pick or FAAB.";
  if (r.conditional) {
    if (!r.condition || !String(r.condition.text || "").trim()) return "A conditional trade needs its condition written out.";
    const scenarios = r.scenarios || [];
    if (!scenarios.every(s => faabOk(s.faab))) return "FAAB is a whole-dollar amount for a season.";
    if (!scenarios.some(s => s.reverse || (s.picks || []).length || (s.faab || []).length)) {
      return "A condition has to change something: undo the trade, or move a pick or FAAB, for at least one answer.";
    }
  }
  if (JSON.stringify(r).length > 100000) return "That record is implausibly large.";
  return null;
}

/** The ledger goes by first names. Trades filed before that hold full ones, and reads are
    public, so names are cut down on the way in and on the way out. */
const firstName = n => (typeof n === "string" && !n.startsWith("(") ? n.trim().split(/\s+/)[0] : n);
function firstNames(record) {
  const side = s => (s ? { ...s, manager: firstName(s.manager) } : s);
  return { ...record, filed_by: firstName(record.filed_by) ?? null,
           side_a: side(record.side_a), side_b: side(record.side_b) };
}

/* ---------- rows ---------- */

/** A full trades row as one value, so a correction can store it and put it back. */
async function snapshot(env, id) {
  const row = await env.LEDGER.prepare(
    `SELECT record_json, status, resolution_json FROM trades WHERE id = ?`).bind(id).first();
  if (!row) return null;
  return {
    record: firstNames(JSON.parse(row.record_json)),
    status: row.status,
    resolution: row.resolution_json ? JSON.parse(row.resolution_json) : null,
  };
}

/** INSERT OR REPLACE for a snapshot. The indexed columns are derived from the record,
    so they can never drift from what record_json says. */
function writeRow(env, snap) {
  const r = firstNames(snap.record);
  return env.LEDGER.prepare(
    `INSERT OR REPLACE INTO trades (id, season, filed_at, filed_by, status, conditional,
       side_a_manager_id, side_a_manager, side_b_manager_id, side_b_manager,
       record_json, resolution_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    r.id, Number(r.season), r.filed_at, r.filed_by || null, snap.status, r.conditional ? 1 : 0,
    r.side_a.manager_id, r.side_a.manager, r.side_b.manager_id, r.side_b.manager,
    JSON.stringify(r), snap.resolution ? JSON.stringify(snap.resolution) : null
  );
}

function logCorrection(env, { tradeId, action, note, before, after }) {
  const id = crypto.randomUUID();
  return {
    id,
    stmt: env.LEDGER.prepare(
      `INSERT INTO corrections (id, trade_id, at, action, note, before_json, after_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id, tradeId, new Date().toISOString(), action, String(note || "").slice(0, 500) || null,
      before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null
    ),
  };
}

/** A trade that stops being conditional has nothing to settle. A resolved conditional
    trade stays resolved through a correction: fixing a typo shouldn't unsettle it. */
function statusFor(record, prev) {
  if (!record.conditional) return { status: "settled", resolution: null };
  if (prev.status === "resolved") return { status: "resolved", resolution: prev.resolution };
  return { status: "pending_condition", resolution: null };
}

/* ---------- commissioner routes ---------- */

async function commish(request, env, url, headers) {
  if (!env.COMMISSIONER_PASSWORD) {
    return reply({ error: "Commissioner tools aren't configured — set COMMISSIONER_PASSWORD on the worker." }, 503, headers);
  }
  if (!passwordOk(request.headers.get("X-Commish-Password"), env.COMMISSIONER_PASSWORD)) {
    return reply({ error: "That's not the commissioner password." }, 403, headers);
  }

  if (request.method === "GET" && url.pathname === "/commish/log") {
    const { results } = await env.LEDGER.prepare(
      `SELECT id, trade_id, at, action, note, before_json, after_json FROM corrections
       ORDER BY at DESC LIMIT 200`).all();
    const version = json => {
      const v = json ? JSON.parse(json) : null;
      return v && { ...v, record: firstNames(v.record) };
    };
    const log = (results || []).map(r => ({
      id: r.id, trade_id: r.trade_id, at: r.at, action: r.action, note: r.note,
      before: version(r.before_json),
      after: version(r.after_json),
    }));
    return reply({ log }, 200, headers);
  }

  const tradeMatch = url.pathname.match(TRADE_PATH);

  if (request.method === "PUT" && tradeMatch) {
    const id = tradeMatch[1];
    const body = await request.json();
    const incoming = body && body.record;
    const problem = validate(incoming);
    if (problem) return reply({ error: problem }, 400, headers);

    const before = await snapshot(env, id);
    if (!before) return reply({ error: "No trade with that id." }, 404, headers);

    // The client can change the terms. It can't change when or in what season the
    // trade was filed, its id, or settlement state it read back from GET /trades.
    const { status: _s, resolution: _r, id: _i, filed_at: _f, season: _y, ...terms } = incoming;
    const now = new Date().toISOString();
    const record = {
      ...terms,
      id,
      season: before.record.season,
      filed_at: before.record.filed_at,
      corrected_at: now,
    };
    const after = { record, ...statusFor(record, before) };
    const log = logCorrection(env, { tradeId: id, action: "edit", note: body.note, before, after });
    await env.LEDGER.batch([writeRow(env, after), log.stmt]);
    return reply({ ok: true, id, correction: log.id }, 200, headers);
  }

  if (request.method === "DELETE" && tradeMatch) {
    const id = tradeMatch[1];
    let note = null;
    try { note = (await request.json()).note; } catch (e) { /* no body */ }
    const before = await snapshot(env, id);
    if (!before) return reply({ error: "No trade with that id." }, 404, headers);
    const log = logCorrection(env, { tradeId: id, action: "delete", note, before, after: null });
    await env.LEDGER.batch([
      env.LEDGER.prepare(`DELETE FROM trades WHERE id = ?`).bind(id),
      log.stmt,
    ]);
    return reply({ ok: true, id, correction: log.id }, 200, headers);
  }

  // Settling a condition: the commissioner says which branch happened. It's logged like any
  // correction, so it can be undone from the log (or reopened with branch: null).
  const resolveMatch = url.pathname.match(RESOLVE_PATH);
  if (request.method === "POST" && resolveMatch) {
    const id = resolveMatch[1];
    const body = await request.json().catch(() => ({}));
    const branch = body.branch ?? null;
    if (branch !== null && branch !== "if_true" && branch !== "if_false") {
      return reply({ error: "branch must be if_true, if_false, or null to reopen." }, 400, headers);
    }
    const before = await snapshot(env, id);
    if (!before) return reply({ error: "No trade with that id." }, 404, headers);
    if (!before.record.conditional) return reply({ error: "That trade has no condition to settle." }, 400, headers);

    const after = branch
      ? { record: before.record, status: "resolved",
          resolution: { branch, met: branch === "if_true", by: "commissioner", at: new Date().toISOString(),
                        note: String(body.note || "").slice(0, 500) || null } }
      : { record: before.record, status: "pending_condition", resolution: null };
    const log = logCorrection(env, { tradeId: id, action: branch ? "resolve" : "reopen", note: body.note, before, after });
    await env.LEDGER.batch([writeRow(env, after), log.stmt]);
    return reply({ ok: true, id, correction: log.id }, 200, headers);
  }

  const restoreMatch = url.pathname.match(RESTORE_PATH);
  if (request.method === "POST" && restoreMatch) {
    const row = await env.LEDGER.prepare(
      `SELECT trade_id, before_json FROM corrections WHERE id = ?`).bind(restoreMatch[1]).first();
    if (!row) return reply({ error: "No correction with that id." }, 404, headers);
    if (!row.before_json) return reply({ error: "That correction didn't replace anything, so there's nothing to restore." }, 400, headers);

    const target = JSON.parse(row.before_json);
    const current = await snapshot(env, row.trade_id);
    const log = logCorrection(env, {
      tradeId: row.trade_id, action: "restore", note: `restored from correction ${restoreMatch[1].slice(0, 8)}`,
      before: current, after: target,
    });
    await env.LEDGER.batch([writeRow(env, target), log.stmt]);
    return reply({ ok: true, id: row.trade_id, correction: log.id }, 200, headers);
  }

  return reply({ error: "No such endpoint." }, 404, headers);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = cors(env, origin);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (url.pathname === "/health") return reply({ ok: true }, 200, headers);

    try {
      if (url.pathname.startsWith("/commish/") || TRADE_PATH.test(url.pathname)) {
        return await commish(request, env, url, headers);
      }

      if (request.method === "POST" && url.pathname === "/trade") {
        if (!env.LEAGUE_PASSWORD) {
          return reply({ error: "Ledger isn't configured yet — the commissioner needs to set the league password." }, 503, headers);
        }
        if (!passwordOk(request.headers.get("X-League-Password"), env.LEAGUE_PASSWORD)) {
          return reply({ error: "That's not the league password." }, 401, headers);
        }

        const body = await request.json();
        const problem = validate(body);
        if (problem) return reply({ error: problem }, 400, headers);
        const record = firstNames(body);

        const id = crypto.randomUUID();
        const filedAt = new Date().toISOString();   // server clock, not the client's

        await env.LEDGER.prepare(
          `INSERT INTO trades (id, season, filed_at, filed_by, status, conditional,
             side_a_manager_id, side_a_manager, side_b_manager_id, side_b_manager, record_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id,
          Number(record.season) || new Date().getUTCFullYear(),
          filedAt,
          record.filed_by || null,
          record.conditional ? "pending_condition" : "settled",
          record.conditional ? 1 : 0,
          record.side_a.manager_id, record.side_a.manager,
          record.side_b.manager_id, record.side_b.manager,
          JSON.stringify({ ...record, id, filed_at: filedAt })
        ).run();

        return reply({ ok: true, id, filed_at: filedAt }, 201, headers);
      }

      if (request.method === "GET" && url.pathname === "/trades") {
        const season = url.searchParams.get("season");
        const limit = Math.min(Number(url.searchParams.get("limit")) || 100, 500);
        const stmt = season
          ? env.LEDGER.prepare(
              `SELECT record_json, status, resolution_json FROM trades
               WHERE season = ? ORDER BY filed_at DESC LIMIT ?`).bind(Number(season), limit)
          : env.LEDGER.prepare(
              `SELECT record_json, status, resolution_json FROM trades
               ORDER BY filed_at DESC LIMIT ?`).bind(limit);

        const { results } = await stmt.all();
        const trades = (results || []).map(row => ({
          ...firstNames(JSON.parse(row.record_json)),
          status: row.status,
          resolution: row.resolution_json ? JSON.parse(row.resolution_json) : null,
        }));
        return reply({ trades }, 200, headers);
      }

      return reply({ error: "No such endpoint." }, 404, headers);
    } catch (err) {
      // Never echo the raw error to the client; it can carry query internals.
      console.error("ledger error", err && err.stack ? err.stack : err);
      return reply({ error: "The ledger hit an error. Copy your record and send it to Jack." }, 500, headers);
    }
  },
};
