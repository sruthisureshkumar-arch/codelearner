const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error('⚠️  WARNING: JWT_SECRET is not set in .env — using insecure fallback. Set it before deploying!');
}
const _JWT_SECRET = JWT_SECRET || 'dev_secret_CHANGE_ME';

const loginGuard = require('./loginGuard');

// Verifies the Bearer token and attaches { id, username, name, role, courseId, lid } to req.user.
// For students it also checks the login is still valid (not logged out / ended
// by the teacher / taken over from another system) and records a heartbeat.
async function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  let payload;
  try {
    payload = jwt.verify(token, _JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }

  try {
    const check = await loginGuard.validate(payload, req);
    if (!check.ok) return res.status(401).json({ error: check.error, code: check.code });
  } catch (err) {
    console.error('loginGuard.validate error:', err.message);
    return res.status(500).json({ error: 'Could not verify your login. Please try again.' });
  }
  req.user = payload;
  next();
}

// Restricts a route to one or more roles, e.g. requireRole('teacher')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to perform this action.' });
    }
    next();
  };
}

module.exports = { authenticate, requireRole };
