'use strict';
// Where persistent data lives. On hosts with temporary disks (most free tiers) point DATA_DIR at a persistent volume.
const path = require('node:path');
const fs = require('node:fs');
const DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const UPLOADS = path.resolve(process.env.UPLOAD_DIR || (process.env.DATA_DIR ? path.join(DATA, 'uploads') : path.join(__dirname, '..', 'public', 'uploads')));
fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(UPLOADS, { recursive: true });
module.exports = { DATA, UPLOADS };
