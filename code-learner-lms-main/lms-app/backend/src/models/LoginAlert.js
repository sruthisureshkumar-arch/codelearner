const mongoose = require('mongoose');

// A suspicious login the guard noticed (and, in enforce mode, refused).
const loginAlertSchema = new mongoose.Schema({
  // SAME_STUDENT_OTHER_SYSTEM  – same account logged in on two systems
  // DIFFERENT_STUDENT_SAME_SYSTEM – a second student account on a system already in use
  // TOKEN_ON_OTHER_SYSTEM      – a login token being used from a different system
  type:              { type: String, required: true },
  blocked:           { type: Boolean, default: true },
  attemptedUsername: { type: String, default: '' },
  attemptedName:     { type: String, default: '' },
  otherUsername:     { type: String, default: '' },
  otherName:         { type: String, default: '' },
  ip:                { type: String, default: '' },
  deviceId:          { type: String, default: '' },
  otherIp:           { type: String, default: '' },
  otherDeviceId:     { type: String, default: '' },
  userAgent:         { type: String, default: '' },
  count:             { type: Number, default: 1 },   // repeats within a minute are merged
}, { timestamps: true });

loginAlertSchema.index({ updatedAt: -1 });

module.exports = mongoose.model('LoginAlert', loginAlertSchema);
