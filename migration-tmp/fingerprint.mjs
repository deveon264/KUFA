import { createHash } from 'crypto';
const fp = s => s ? createHash('sha256').update(s).digest('hex').slice(0, 12) : '(unset)';
const OLD = process.env.OLD_DATABASE_URL;
const NEW = process.env.DATABASE_URL;
function host(u) { try { return createHash('sha256').update(new URL(u).hostname).digest('hex').slice(0, 12); } catch { return '(parse-fail)'; } }
function dbname(u) { try { return new URL(u).pathname; } catch { return '(parse-fail)'; } }
console.log('OLD full-fp:', fp(OLD), '| host-fp:', host(OLD), '| dbpath:', dbname(OLD));
console.log('NEW full-fp:', fp(NEW), '| host-fp:', host(NEW), '| dbpath:', dbname(NEW));
console.log('OLD === NEW (full string):', OLD === NEW);
console.log('Same hostname:', (() => { try { return new URL(OLD).hostname === new URL(NEW).hostname; } catch { return 'err'; } })());
