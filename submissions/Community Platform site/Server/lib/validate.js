const { httpError } = require('./httpError');

// Trim a string field and enforce presence and length. Throws a 400 on failure.
exports.text = (value, { max, label, required = true }) => {
  const s = typeof value === 'string' ? value.trim() : '';
  if (required && !s) throw httpError(400, `${label} is required`);
  if (s.length > max) throw httpError(400, `${label} must be ${max} characters or fewer`);
  return s;
};