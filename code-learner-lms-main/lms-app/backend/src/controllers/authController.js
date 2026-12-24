const jwt  = require('jsonwebtoken');
const User = require('../models/User');
const loginGuard = require('../middleware/loginGuard');

const JWT_SECRET     = process.env.JWT_SECRET || 'dev_secret';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

// lid = id of this login's ActiveLogin record (students only) — lets the server
// tell whether the login is still valid and where it came from.
function signToken(user, lid) {
  return jwt.sign(
    { id: user._id, username: user.username, role: user.role, name: user.name, courseId: user.courseId, ...(lid ? { lid } : {}) },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

// POST /api/auth/register  { username, password, name, role, courseId, rollNumber }
exports.register = async (req, res) => {
  try {
    const { username, password, name, role, courseId, rollNumber } = req.body;

    if (!username || !password || !name || !role) {
      return res.status(400).json({ error: 'username, password, name and role are required.' });
    }
    if (!['student', 'teacher'].includes(role)) {
      return res.status(400).json({ error: 'role must be "student" or "teacher".' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (role === 'student' && (!rollNumber || !rollNumber.trim())) {
      return res.status(400).json({ error: 'Roll number is required for students.' });
    }

    const existing = await User.findOne({ username: username.trim().toLowerCase() });
    if (existing) {
      return res.status(409).json({ error: 'That username is already taken.' });
    }

    const user = await User.create({
      username: username.trim().toLowerCase(),
      passwordHash: password, // hashed by pre-save hook
      name: name.trim(),
      role,
      courseId: courseId || 'course-001',
      rollNumber: role === 'student' ? rollNumber.trim() : '',
    });

    const guard = await loginGuard.enter(user, req);
    if (!guard.ok) {
      // The account was created, but this system can't be used to log in right now
      return res.status(guard.status).json({ error: guard.error, code: guard.code });
    }
    const token = signToken(user, guard.lid);
    res.status(201).json({ token, user });
  } catch (err) {
    console.error('register error:', err);
    res.status(500).json({ error: err.message });
  }
};

// POST /api/auth/login  { username, password }
exports.login = async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'username and password are required.' });
    }

    const user = await User.findOne({ username: username.trim().toLowerCase() });
    if (!user) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const match = await user.comparePassword(password);
    if (!match) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    // Block a second login of the same student on another system, or a second
    // student on a system already in use (teachers are never restricted)
    const guard = await loginGuard.enter(user, req);
    if (!guard.ok) {
      return res.status(guard.status).json({ error: guard.error, code: guard.code });
    }

    const token = signToken(user, guard.lid);
    res.json({ token, user });
  } catch (err) {
    console.error('login error:', err);
    res.status(500).json({ error: err.message });
  }
};

// POST /api/auth/logout  (requires auth) — frees this system for the next student
exports.logout = async (req, res) => {
  try {
    await loginGuard.leave(req.user.lid, 'logout');
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/auth/me  (requires auth middleware)
exports.me = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ error: 'User not found.' });
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
