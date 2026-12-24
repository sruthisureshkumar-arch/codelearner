/**
 * Login guard — detects (and by default blocks):
 *   1. the SAME student logged in on two different systems at once
 *   2. a DIFFERENT student logging in on a system another student is still using
 *
 * A "system" is identified by its IP address and/or a random device id that the
 * browser keeps in localStorage (sent as the X-Device-Id header). Two logins are
 * from the same system if the IPs match OR the (non-empty) device ids match.
 *
 * "Active" = not logged out and seen within LOGIN_ACTIVE_WINDOW_SEC (default 180s;
 * the browser sends a heartbeat every 30s). Logging out frees the system at once.
 * Teachers are never restricted.
 *
 * .env:  LOGIN_GUARD = enforce (default) | alert (log only, never block) | off
 *        LOGIN_ACTIVE_WINDOW_SEC = 180
 *        TRUST_PROXY = (see server.js) set to 1 when behind nginx / a gateway
 */
const ActiveLogin = require('../models/ActiveLogin');
const LoginAlert  = require('../models/LoginAlert');

const mode     = () => (process.env.LOGIN_GUARD || 'enforce').toLowerCase();
const windowMs = () => (parseInt(process.env.LOGIN_ACTIVE_WINDOW_SEC, 10) || 180) * 1000;

function clientIp(req) {
  let ip = req.ip || (req.socket && req.socket.remoteAddress) || '';
  ip = ip.replace(/^::ffff:/, '');
  if (ip === '::1') ip = '127.0.0.1';
  return ip;
}

function deviceIdOf(req) {
  const d = (req.get && req.get('X-Device-Id')) || '';
  return /^[A-Za-z0-9-]{8,64}$/.test(d) ? d : '';
}

// Same physical system? IP match, or matching (non-empty) device id.
const sameSystem = (rec, ip, deviceId) =>
  (!!rec.ip && rec.ip === ip) || (!!deviceId && rec.deviceId === deviceId);

async function activeStudentLogins() {
  return ActiveLogin.find({
    role: 'student', endedAt: null,
    lastSeen: { $gt: new Date(Date.now() - windowMs()) },
  });
}

// Returns the first rule this login would break, or null.
function findConflict(actives, username, ip, deviceId, excludeId) {
  const others = actives.filter(a => !excludeId || String(a._id) !== String(excludeId));
  const dup = others.find(a => a.username === username && !sameSystem(a, ip, deviceId));
  if (dup) return {
    type: 'SAME_STUDENT_OTHER_SYSTEM', code: 'ALREADY_LOGGED_IN', other: dup,
    message: 'This account is already logged in on another system. Log out there first, or ask your teacher to end that login.',
  };
  const shared = others.find(a => a.username !== username && sameSystem(a, ip, deviceId));
  if (shared) return {
    type: 'DIFFERENT_STUDENT_SAME_SYSTEM', code: 'SYSTEM_IN_USE', other: shared,
    message: 'Another student is still logged in on this computer. They must log out first (or ask your teacher).',
  };
  return null;
}

// Record an alert; repeats of the same thing within a minute are merged.
async function raiseAlert(type, blocked, attempted, other, ip, deviceId, req) {
  const base = { type, attemptedUsername: attempted.username, ip };
  const recent = await LoginAlert.findOne({ ...base, updatedAt: { $gt: new Date(Date.now() - 60000) } });
  if (recent) { recent.count += 1; recent.blocked = blocked; return recent.save(); }
  return LoginAlert.create({
    ...base, blocked,
    attemptedName: attempted.name || '',
    otherUsername: other.username || '', otherName: other.name || '',
    deviceId, otherIp: other.ip || '', otherDeviceId: other.deviceId || '',
    userAgent: (req.get && req.get('User-Agent') || '').slice(0, 200),
  });
}

/** Called after the password is verified. Returns { ok, lid } or { ok:false, status, code, error } */
async function enter(user, req) {
  if (user.role !== 'student' || mode() === 'off') return { ok: true, lid: null };
  const ip = clientIp(req), deviceId = deviceIdOf(req);

  const actives = await activeStudentLogins();
  const c = findConflict(actives, user.username, ip, deviceId);
  if (c) {
    const blocked = mode() === 'enforce';
    await raiseAlert(c.type, blocked, user, c.other, ip, deviceId, req);
    if (blocked) return { ok: false, status: 403, code: c.code, error: c.message };
  }

  // Close this student's earlier logins from the same system (re-login after a
  // closed tab) and any stale ones; keep a live login from another system
  // (only possible in 'alert' mode).
  const mine = await ActiveLogin.find({ username: user.username, endedAt: null });
  const stale = Date.now() - windowMs();
  for (const a of mine) {
    if (a.lastSeen.getTime() < stale || sameSystem(a, ip, deviceId)) {
      a.endedAt = new Date(); a.endReason = 'replaced'; await a.save();
    }
  }
  const rec = await ActiveLogin.create({
    username: user.username, name: user.name, role: user.role, ip, deviceId,
    userAgent: (req.get('User-Agent') || '').slice(0, 200),
  });
  return { ok: true, lid: String(rec._id) };
}

/** Called on every authenticated request from a student. Returns { ok } or { ok:false, error, code } */
async function validate(payload, req) {
  if (payload.role !== 'student' || mode() === 'off') return { ok: true };
  if (!payload.lid) return { ok: false, error: 'Please log in again.', code: 'RELOGIN' };

  const rec = await ActiveLogin.findById(payload.lid);
  if (!rec || rec.endedAt) {
    return { ok: false, error: 'Your login has ended (logged out, or ended by your teacher). Please log in again.', code: 'LOGIN_ENDED' };
  }
  const ip = clientIp(req), deviceId = deviceIdOf(req);
  const enforce = mode() === 'enforce';

  // The token is being used from a different system than it was issued to
  if (!sameSystem(rec, ip, deviceId)) {
    await raiseAlert('TOKEN_ON_OTHER_SYSTEM', enforce, { username: rec.username, name: rec.name }, rec, ip, deviceId, req);
    if (enforce) return { ok: false, error: 'This login is in use on another system. Please log in again.', code: 'OTHER_SYSTEM' };
  }

  // Came back after being idle: make sure nobody took over in the meantime
  if (Date.now() - rec.lastSeen.getTime() > windowMs()) {
    const c = findConflict(await activeStudentLogins(), rec.username, ip, deviceId, rec._id);
    if (c) {
      await raiseAlert(c.type, enforce, { username: rec.username, name: rec.name }, c.other, ip, deviceId, req);
      if (enforce) {
        rec.endedAt = new Date(); rec.endReason = 'conflict'; await rec.save();
        return { ok: false, error: c.message, code: c.code };
      }
    }
  }

  if (Date.now() - rec.lastSeen.getTime() > 10000 || rec.ip !== ip) {
    rec.lastSeen = new Date();
    if (rec.ip !== ip && deviceId && rec.deviceId === deviceId) rec.ip = ip; // same browser, new network address
    await rec.save();
  }
  return { ok: true };
}

async function leave(lid, reason = 'logout') {
  if (!lid) return;
  await ActiveLogin.updateOne({ _id: lid, endedAt: null }, { $set: { endedAt: new Date(), endReason: reason } });
}

module.exports = { enter, validate, leave, clientIp, deviceIdOf, windowMs, findConflict, sameSystem };
