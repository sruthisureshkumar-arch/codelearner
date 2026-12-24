const express = require('express');
const router  = express.Router();
const ActiveLogin = require('../models/ActiveLogin');
const LoginAlert  = require('../models/LoginAlert');
const loginGuard  = require('../middleware/loginGuard');
const { authenticate, requireRole } = require('../middleware/auth');

router.use(authenticate, requireRole('teacher'));

// GET /api/monitor/logins — students currently logged in, with where from
router.get('/logins', async (req, res) => {
  try {
    const since = new Date(Date.now() - loginGuard.windowMs());
    const rows = await ActiveLogin.find({ role: 'student', endedAt: null, lastSeen: { $gt: since } }).sort({ username: 1 });
    // Flag logins that share a system (same IP or device) so the teacher sees it at a glance
    const out = rows.map(r => {
      const sharing = rows.filter(o => String(o._id) !== String(r._id) && o.username !== r.username
        && ((o.ip && o.ip === r.ip) || (o.deviceId && o.deviceId === r.deviceId))).map(o => o.username);
      return { ...r.toObject(), idleSec: Math.round((Date.now() - r.lastSeen.getTime()) / 1000), sharedWith: sharing };
    });
    res.json({ windowSec: Math.round(loginGuard.windowMs() / 1000), mode: (process.env.LOGIN_GUARD || 'enforce').toLowerCase(), logins: out });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/monitor/alerts — recent suspicious / blocked logins
router.get('/alerts', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
    res.json(await LoginAlert.find({}).sort({ updatedAt: -1 }).limit(limit));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/monitor/alerts/clear — remove all alerts
router.post('/alerts/clear', async (req, res) => {
  try { res.json({ deleted: (await LoginAlert.deleteMany({})).deletedCount }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/monitor/logins/:id/end — force a student's login to end
// (e.g. a PC crashed and the student is stuck on "already logged in")
router.post('/logins/:id/end', async (req, res) => {
  try {
    await loginGuard.leave(req.params.id, 'teacher');
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
