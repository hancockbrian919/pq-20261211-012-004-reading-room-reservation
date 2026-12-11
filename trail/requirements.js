export class Denied extends Error {
  constructor(code, message, status = 422, details = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function requireThat(passed, code, message, status, details) {
  if (!passed) throw new Denied(code, message, status, details);
}

export function text(value, label, maximum) {
  requireThat(typeof value === 'string', 'invalid_text', '请填写' + label);
  const clean = value.trim();
  requireThat(clean.length && clean.length <= maximum && !/[\u0000-\u001f]/u.test(clean),
    'invalid_text', label + '内容错误');
  return clean;
}

export function integer(value, name, min, max) {
  requireThat(Number.isSafeInteger(value) && value >= min && value <= max,
    'invalid_number', name + '超出范围');
  return value;
}

export function own(record, key, name) {
  requireThat(typeof key === 'string' && Object.hasOwn(record, key), 'missing', '找不到' + name, 404);
  return record[key];
}
