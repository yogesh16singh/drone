export const clean = (value, max = 160) => typeof value === 'string' ? value.trim().slice(0, max) : '';
export const number = (value, min, max) => typeof value === 'number' && value >= min && value <= max;
export const point = value => Array.isArray(value) && value.length === 2 && value.every(n => number(n, 0, 1));
export const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
