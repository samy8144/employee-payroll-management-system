import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(password, salt, 64));
}

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => ymd(new Date());
export const nowTime = () => new Date().toTimeString().slice(0, 8);

export function monthRange(year, month) {
  return { start: `${year}-${pad(month)}-01`, end: ymd(new Date(year, month, 0)), days: new Date(year, month, 0).getDate() };
}

export function dayBefore(date) {
  const [y, m, d] = date.split('-').map(Number);
  return ymd(new Date(y, m - 1, d - 1));
}
