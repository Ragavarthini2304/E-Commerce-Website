'use strict';
class HttpError extends Error {
  constructor(status, message, details, code) { super(message); this.status = status; this.details = details; this.code = code; }
}
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const str = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;
const money = (n) => '₹' + Number(n).toLocaleString('en-IN');
module.exports = { HttpError, isInt, str, money };
