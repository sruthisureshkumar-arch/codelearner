const mongoose = require('mongoose');

// One row per login. A login is "active" while endedAt is null and lastSeen is
// recent (the browser sends a heartbeat every ~30s). Used to detect a student
// logged in on two systems, or two students on one system.
const activeLoginSchema = new mongoose.Schema({
  username:  { type: String, required: true, index: true },
  name:      { type: String, default: '' },
  role:      { type: String, default: 'student' },
  ip:        { type: String, default: '' },
  deviceId:  { type: String, default: '' },   // random id kept in the browser's localStorage
  userAgent: { type: String, default: '' },
  lastSeen:  { type: Date, default: Date.now },
  endedAt:   { type: Date, default: null },
  endReason: { type: String, default: '' },   // logout | replaced | teacher | conflict | expired
}, { timestamps: true });

activeLoginSchema.index({ endedAt: 1, lastSeen: -1 });

module.exports = mongoose.model('ActiveLogin', activeLoginSchema);
