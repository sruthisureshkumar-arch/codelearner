const mongoose = require('mongoose');
const bcrypt   = require('bcryptjs');

const sessionSchema = new mongoose.Schema({
  name:                  { type: String, required: true, trim: true },
  description:           { type: String, default: '', trim: true },
  courseId:              { type: String, required: true },
  createdBy:             { type: String, required: true },
  isTimed:               { type: Boolean, default: false },
  durationMinutes:       { type: Number, default: 30 },
  isActive:              { type: Boolean, default: false },
  questions:             [{ type: mongoose.Schema.Types.ObjectId, ref: 'Question' }],
  // 0 = every student gets all questions. N > 0 = each student gets their own
  // random (but stable) subset of N of this session's questions.
  questionsPerStudent:   { type: Number, default: 0, min: 0 },
  // Optional password students must enter to open the session.
  // passwordHash = bcrypt hash used for checking; accessPassword = plaintext
  // kept only so the teacher can see it (stripped from student responses).
  passwordHash:          { type: String, default: '' },
  accessPassword:        { type: String, default: '' },
}, { timestamps: true });

// Hash the session password before saving, only if it changed (and is non-empty)
sessionSchema.pre('save', async function (next) {
  if (!this.isModified('passwordHash') || !this.passwordHash) return next();
  const salt = await bcrypt.genSalt(10);
  this.passwordHash = await bcrypt.hash(this.passwordHash, salt);
  next();
});

sessionSchema.methods.comparePassword = function (plain) {
  return bcrypt.compare(String(plain || ''), this.passwordHash);
};

// Never leak the hash; expose a hasPassword flag instead
sessionSchema.methods.toJSON = function () {
  const obj = this.toObject();
  obj.hasPassword = !!obj.passwordHash;
  delete obj.passwordHash;
  return obj;
};

module.exports = mongoose.model('Session', sessionSchema);
