/**
 * An in-memory stand-in for MongoDB, so route tests run the real models and handlers without a server.
 * It sits under Mongoose (schemas, casting and defaults stay real) and covers what this app uses:
 * the query, update and aggregation operators below, and unique indexes. Import it before anything
 * from dist/ and call resetDb() between tests.
 */
import mongoose from 'mongoose';

const { ObjectId } = mongoose.mongo;
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof RegExp) && !Buffer.isBuffer(v) && v._bsontype === undefined;
// A mongoose subdocument is stored as MongoDB would get it.
const copy = (v) => (Array.isArray(v) ? v.map(copy) : typeof v?.toBSON === 'function' && isPlain(v) ? copy(v.toBSON()) : isPlain(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, copy(x)])) : v instanceof Date ? new Date(v) : v);
const norm = (v) => (v instanceof Date ? v.getTime() : v?._bsontype ? String(v) : v === undefined ? null : v);
const rank = (v) => (v === null || v === undefined ? 0 : typeof v === 'number' ? 1 : typeof v === 'string' ? 2 : isPlain(v) ? 3 : Array.isArray(v) ? 4 : v._bsontype ? 5 : typeof v === 'boolean' ? 6 : 7);
function compare(a, b) {
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  const x = norm(a), y = norm(b);
  if (typeof x === 'object' && x) return JSON.stringify(x) < JSON.stringify(y) ? -1 : JSON.stringify(x) > JSON.stringify(y) ? 1 : 0;
  return x < y ? -1 : x > y ? 1 : 0;
}
const same = (a, b) => rank(a) === rank(b) && compare(a, b) === 0;

/** Every value a dotted path reaches (arrays fan out, as in MongoDB). */
function reach(doc, path) {
  let now = [doc];
  for (const part of path.split('.')) {
    const next = [];
    for (const v of now) {
      if (Array.isArray(v)) { if (/^\d+$/.test(part)) next.push(v[part]); else for (const x of v) if (isPlain(x)) next.push(x[part]); }
      else if (isPlain(v)) next.push(v[part]);
      else next.push(undefined);
    }
    now = next;
  }
  return now.length ? now : [undefined];
}
const get = (doc, path) => path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), doc);

function test(values, cond) {
  const any = (f) => values.some((v) => f(v) || (Array.isArray(v) && v.some(f)));
  if (cond instanceof RegExp) return any((v) => typeof v === 'string' && cond.test(v));
  if (!isPlain(cond) || !Object.keys(cond).some((k) => k.startsWith('$'))) return any((v) => same(v, cond));
  return Object.entries(cond).every(([op, arg]) => {
    const ordered = (f) => any((v) => v !== undefined && v !== null && rank(v) === rank(arg) && f(compare(v, arg)));
    switch (op) {
      case '$eq': return any((v) => same(v, arg));
      case '$ne': return !any((v) => same(v, arg));
      case '$in': return any((v) => arg.some((a) => (a instanceof RegExp ? a.test(v) : same(v, a))));
      case '$nin': return !any((v) => arg.some((a) => same(v, a)));
      case '$gt': return ordered((c) => c > 0);
      case '$gte': return ordered((c) => c >= 0);
      case '$lt': return ordered((c) => c < 0);
      case '$lte': return ordered((c) => c <= 0);
      case '$exists': return values.some((v) => v !== undefined) === !!arg;
      case '$size': return values.some((v) => Array.isArray(v) && v.length === arg);
      case '$regex': return any((v) => typeof v === 'string' && new RegExp(arg, cond.$options || arg.flags || '').test(v));
      case '$options': return true;
      case '$not': return !test(values, arg);
      case '$elemMatch': return values.some((v) => Array.isArray(v) && v.some((x) => (isPlain(x) ? matches(x, arg) : test([x], arg))));
      default: throw new Error(`memoryDb: query operator ${op}`);
    }
  });
}
export function matches(doc, query = {}) {
  return Object.entries(query).every(([k, cond]) => {
    if (cond === undefined) return true;
    if (k === '$or') return cond.some((q) => matches(doc, q));
    if (k === '$and') return cond.every((q) => matches(doc, q));
    if (k === '$nor') return !cond.some((q) => matches(doc, q));
    if (k === '$expr') return !!expr(cond, doc);
    return test(reach(doc, k), cond);
  });
}

function setPath(doc, path, value) {
  const parts = path.split('.');
  let o = doc;
  for (const p of parts.slice(0, -1)) o = isPlain(o[p]) || Array.isArray(o[p]) ? o[p] : (o[p] = {});
  o[parts.at(-1)] = copy(value);
}
function unsetPath(doc, path) {
  const parts = path.split('.');
  const o = get(doc, parts.slice(0, -1).join('.')) ?? (parts.length === 1 ? doc : null);
  const at = parts.length === 1 ? doc : o;
  if (at) delete at[parts.at(-1)];
}
function applyUpdate(doc, update, inserting = false) {
  if (Array.isArray(update)) { for (const stage of update) for (const [op, arg] of Object.entries(stage)) { if (op !== '$set') throw new Error(`memoryDb: pipeline update ${op}`); for (const [k, v] of Object.entries(arg)) setPath(doc, k, expr(v, doc)); } return; }
  for (const [op, arg] of Object.entries(update)) {
    for (const [path, v] of Object.entries(arg ?? {})) {
      const was = get(doc, path);
      switch (op) {
        case '$set': setPath(doc, path, v); break;
        case '$setOnInsert': if (inserting) setPath(doc, path, v); break;
        case '$unset': unsetPath(doc, path); break;
        case '$inc': setPath(doc, path, (was ?? 0) + v); break;
        case '$max': if (was === undefined || compare(v, was) > 0) setPath(doc, path, v); break;
        case '$min': if (was === undefined || compare(v, was) < 0) setPath(doc, path, v); break;
        case '$push': case '$addToSet': {
          const list = Array.isArray(was) ? [...was] : [];
          for (const x of isPlain(v) && v.$each ? v.$each : [v]) if (op === '$push' || !list.some((y) => same(x, y))) list.push(x);
          setPath(doc, path, isPlain(v) && v.$slice !== undefined ? (v.$slice < 0 ? list.slice(v.$slice) : list.slice(0, v.$slice)) : list);
          break;
        }
        case '$pull': setPath(doc, path, (was ?? []).filter((x) => !(isPlain(x) && isPlain(v) ? matches(x, v) : test([x], v)))); break;
        case '$currentDate': setPath(doc, path, new Date()); break;
        default: throw new Error(`memoryDb: update operator ${op}`);
      }
    }
  }
}

function expr(e, doc) {
  if (typeof e === 'string' && e.startsWith('$')) { const path = e.slice(1), v = reach(doc, path); return path.includes('.') && Array.isArray(get(doc, path.split('.')[0])) ? v.filter((x) => x !== undefined) : v[0]; }
  if (Array.isArray(e)) return e.map((x) => expr(x, doc));
  if (!isPlain(e)) return e;
  const [op] = Object.keys(e);
  if (!op?.startsWith('$')) return Object.fromEntries(Object.entries(e).map(([k, v]) => [k, expr(v, doc)]));
  const a = e[op];
  const v = () => a.map((x) => expr(x, doc));
  switch (op) {
    case '$literal': return a;
    case '$ifNull': { for (const x of a.slice(0, -1)) { const y = expr(x, doc); if (y !== null && y !== undefined) return y; } return expr(a.at(-1), doc); }
    case '$cond': { const [i, t, f] = Array.isArray(a) ? a : [a.if, a.then, a.else]; return expr(i, doc) ? expr(t, doc) : expr(f, doc); }
    case '$eq': { const [x, y] = v(); return same(x, y); }
    case '$ne': { const [x, y] = v(); return !same(x, y); }
    case '$gt': { const [x, y] = v(); return compare(x, y) > 0; }
    case '$gte': { const [x, y] = v(); return compare(x, y) >= 0; }
    case '$lt': { const [x, y] = v(); return compare(x, y) < 0; }
    case '$lte': { const [x, y] = v(); return compare(x, y) <= 0; }
    case '$and': return v().every(Boolean);
    case '$or': return v().some(Boolean);
    case '$not': return !expr(Array.isArray(a) ? a[0] : a, doc);
    case '$add': return v().reduce((x, y) => x + y, 0);
    case '$size': return expr(a, doc).length;
    case '$strLenBytes': return Buffer.byteLength(expr(a, doc));
    case '$arrayElemAt': { const [list, i] = v(); return list?.at?.(i); }
    case '$dateToString': { const d = expr(a.date, doc); return new Date(d).toISOString().slice(0, 7); }
    default: throw new Error(`memoryDb: expression ${op}`);
  }
}
function project(doc, spec) {
  if (!spec || !Object.keys(spec).length) return copy(doc);
  const keys = Object.entries(spec);
  const include = keys.some(([k, v]) => (k !== '_id' || keys.length === 1) && v !== 0 && v !== false);
  if (!include) { const out = copy(doc); for (const [k] of keys) unsetPath(out, k); return out; }
  const out = {};
  if (doc._id !== undefined && spec._id !== 0 && spec._id !== false) out._id = copy(doc._id);
  for (const [k, v] of keys) {
    if (k === '_id') continue;
    const value = v === 1 || v === true ? get(doc, k) : expr(v, doc);
    if (value !== undefined) setPath(out, k, value);
  }
  return out;
}
const sorter = (spec) => { const list = spec instanceof Map ? [...spec] : Object.entries(spec); return (x, y) => { for (const [k, d] of list) { const c = compare(get(x, k), get(y, k)); if (c) return Number(d) < 0 || d === 'desc' ? -c : c; } return 0; }; };

class Cursor {
  constructor(run, options = {}) { this.run = run; this.o = { ...options }; }
  sort(s) { this.o.sort = s; return this; }
  skip(n) { this.o.skip = n; return this; }
  limit(n) { this.o.limit = n; return this; }
  project(p) { this.o.projection = p; return this; }
  async toArray() {
    await null;
    let rows = this.run();
    if (this.o.sort && (this.o.sort.size ?? Object.keys(this.o.sort).length)) rows = [...rows].sort(sorter(this.o.sort));
    if (this.o.skip) rows = rows.slice(this.o.skip);
    if (this.o.limit) rows = rows.slice(0, Math.abs(this.o.limit));
    return rows.map((r) => project(r, this.o.projection));
  }
  async next() { this.rows ??= await this.toArray(); return this.rows.shift() ?? null; }
  async close() {}
  on() { return this; }
  async *[Symbol.asyncIterator]() { for (const r of await this.toArray()) yield r; }
}

const store = new Map();
/** Calls per collection, for tests about how much work a request makes. */
export const calls = [];
class Collection {
  constructor(name) { this.name = name; this.collectionName = name; }
  get docs() { if (!store.has(this.name)) store.set(this.name, []); return store.get(this.name); }
  set docs(v) { store.set(this.name, v); }
  note(op, arg) { calls.push({ collection: this.name, op, arg }); }
  unique() {
    const model = Object.values(mongoose.models).find((m) => m.collection.name === this.name);
    return [{ _id: 1 }].concat(model ? model.schema.indexes().filter(([, o]) => o.unique).map(([k, o]) => Object.assign(Object.create({ options: o }), k)) : []);
  }
  check(doc) {
    for (const keys of this.unique()) {
      const names = Object.keys(keys), o = keys.options ?? {};
      if (o.sparse && names.every((k) => get(doc, k) === undefined)) continue;
      if (o.partialFilterExpression && !matches(doc, o.partialFilterExpression)) continue;
      const clash = this.docs.find((d) => d !== doc && names.every((k) => same(get(d, k), get(doc, k))) && (!o.partialFilterExpression || matches(d, o.partialFilterExpression)));
      if (clash) throw Object.assign(new Error(`E11000 duplicate key error collection: ${this.name} index: ${names.join('_')}`), { code: 11000, name: 'MongoServerError', keyPattern: { ...keys } });
    }
  }
  find(q, o = {}) { this.note('find', q); return new Cursor(() => this.docs.filter((d) => matches(d, q)), o); }
  async findOne(q, o = {}) { this.note('findOne', q); return (await new Cursor(() => this.docs.filter((d) => matches(d, q)), { ...o, limit: 1 }).toArray())[0] ?? null; }
  async countDocuments(q = {}) { this.note('count', q); await null; return this.docs.filter((d) => matches(d, q)).length; }
  async estimatedDocumentCount() { return this.docs.length; }
  async distinct(k, q = {}) { this.note('distinct', q); await null; const out = []; for (const d of this.docs) if (matches(d, q)) for (const v of reach(d, k).flat()) if (v !== undefined && !out.some((x) => same(x, v))) out.push(v); return out; }
  async insertOne(doc) {
    this.note('insertOne', doc); await null;
    const d = copy(doc); d._id ??= new ObjectId(); this.check(d); this.docs.push(d);
    return { acknowledged: true, insertedId: d._id };
  }
  async insertMany(list, o = {}) {
    this.note('insertMany', list); await null; const ids = {}; const errors = [];
    for (const [i, doc] of list.entries()) { try { const d = copy(doc); d._id ??= new ObjectId(); this.check(d); this.docs.push(d); ids[i] = d._id; } catch (e) { if (o.ordered !== false) throw e; errors.push(e); } }
    if (errors.length) throw Object.assign(errors[0], { insertedIds: ids, writeErrors: errors, result: { insertedIds: ids } });
    return { acknowledged: true, insertedCount: list.length, insertedIds: ids };
  }
  change(rows, update, replace) {
    let n = 0;
    for (const d of rows) {
      const before = JSON.stringify(d), was = copy(d);
      if (replace) { for (const k of Object.keys(d)) if (k !== '_id') delete d[k]; Object.assign(d, copy(update)); } else applyUpdate(d, update);
      try { this.check(d); } catch (e) { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, was); throw e; }
      if (JSON.stringify(d) !== before) n++;
    }
    return n;
  }
  upsert(q, update) {
    const d = {};
    for (const [k, v] of Object.entries(q)) if (!k.startsWith('$') && !(isPlain(v) && Object.keys(v).some((x) => x.startsWith('$')))) setPath(d, k, v);
    applyUpdate(d, update, true); d._id ??= new ObjectId(); this.check(d); this.docs.push(d); return d;
  }
  async updateOne(q, u, o = {}) { return this.updates(q, u, o, 1); }
  async updateMany(q, u, o = {}) { return this.updates(q, u, o, Infinity); }
  async updates(q, u, o, max) {
    this.note(max === 1 ? 'updateOne' : 'updateMany', q); await null;
    const rows = this.docs.filter((d) => matches(d, q)).slice(0, max);
    if (!rows.length && o.upsert) { const d = this.upsert(q, u); return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: d._id }; }
    return { acknowledged: true, matchedCount: rows.length, modifiedCount: this.change(rows, u), upsertedCount: 0, upsertedId: null };
  }
  async replaceOne(q, doc) { await null; const rows = this.docs.filter((d) => matches(d, q)).slice(0, 1); return { matchedCount: rows.length, modifiedCount: this.change(rows, doc, true) }; }
  async findOneAndUpdate(q, u, o = {}) {
    this.note('findOneAndUpdate', q); await null;
    let rows = this.docs.filter((d) => matches(d, q)); if (o.sort) rows = rows.sort(sorter(o.sort));
    let d = rows[0], before = d && copy(d);
    if (!d) { if (!o.upsert) return o.includeResultMetadata ? { value: null, lastErrorObject: { updatedExisting: false, n: 0 } } : null; d = this.upsert(q, u); before = null; } else this.change([d], u);
    const value = o.returnDocument === 'after' ? copy(d) : before;
    const out = value && project(value, o.projection);
    return o.includeResultMetadata ? { value: out, lastErrorObject: { updatedExisting: !!before, n: 1 } } : out;
  }
  async findOneAndDelete(q, o = {}) { this.note('findOneAndDelete', q); await null; const d = this.docs.filter((x) => matches(x, q))[0]; if (d) this.docs = this.docs.filter((x) => x !== d); return o.includeResultMetadata ? { value: d ?? null } : d ?? null; }
  async deleteOne(q) { this.note('deleteOne', q); await null; const d = this.docs.find((x) => matches(x, q)); if (d) this.docs = this.docs.filter((x) => x !== d); return { acknowledged: true, deletedCount: d ? 1 : 0 }; }
  async deleteMany(q = {}) { this.note('deleteMany', q); await null; const before = this.docs.length; this.docs = this.docs.filter((d) => !matches(d, q)); return { acknowledged: true, deletedCount: before - this.docs.length }; }
  async bulkWrite(ops) { let n = 0; for (const op of ops) { const [k, a] = Object.entries(op)[0]; if (k === 'insertOne') await this.insertOne(a.document); else if (k.startsWith('delete')) await this[k](a.filter); else { const r = await this[k](a.filter, a.update ?? a.replacement, a); n += r.modifiedCount; } } return { ok: 1, modifiedCount: n, insertedCount: 0, deletedCount: 0, upsertedCount: 0, matchedCount: n, getWriteErrors: () => [], hasWriteErrors: () => false }; }
  aggregate(pipeline) { this.note('aggregate', pipeline); return new Cursor(() => runPipeline(this.docs.map(copy), pipeline)); }
  async createIndex() { return 'ok'; } async createIndexes() { return ['ok']; } async dropIndex() {} async indexes() { return []; }
  listIndexes() { return { toArray: async () => [] }; }
}
function runPipeline(rows, pipeline) {
  for (const stage of pipeline) {
    const [op, a] = Object.entries(stage)[0];
    if (op === '$match') rows = rows.filter((d) => matches(d, a));
    else if (op === '$project') rows = rows.map((d) => project(d, a));
    else if (op === '$set' || op === '$addFields') rows = rows.map((d) => { const vals = Object.entries(a).map(([k, e]) => [k, expr(e, d)]); for (const [k, v] of vals) if (v !== undefined) setPath(d, k, v); return d; });
    else if (op === '$unset') rows.forEach((d) => [a].flat().forEach((k) => unsetPath(d, k)));
    else if (op === '$sort') rows = [...rows].sort(sorter(a));
    else if (op === '$limit') rows = rows.slice(0, a);
    else if (op === '$skip') rows = rows.slice(a);
    else if (op === '$count') rows = rows.length ? [{ [a]: rows.length }] : [];
    else if (op === '$unwind') { const p = (typeof a === 'string' ? a : a.path).slice(1); rows = rows.flatMap((d) => (get(d, p) ?? []).map((v) => { const c = copy(d); setPath(c, p, v); return c; })); }
    else if (op === '$lookup') { const other = new Collection(a.from).docs; rows.forEach((d) => { d[a.as] = runPipeline(other.filter((o) => reach(o, a.foreignField).some((v) => reach(d, a.localField).some((w) => same(v, w)))).map(copy), a.pipeline ?? []); }); }
    else if (op === '$group') {
      const groups = new Map();
      for (const d of rows) {
        const id = expr(a._id, d) ?? null, key = JSON.stringify(norm(id));
        if (!groups.has(key)) groups.set(key, { id, rows: [] });
        groups.get(key).rows.push(d);
      }
      rows = [...groups.values()].map((g) => Object.fromEntries([['_id', g.id], ...Object.entries(a).filter(([k]) => k !== '_id').map(([k, acc]) => {
        const [f, e] = Object.entries(acc)[0], vals = g.rows.map((d) => expr(e, d));
        if (f === '$sum') return [k, vals.reduce((x, y) => x + (typeof y === 'number' ? y : 0), 0)];
        if (f === '$max') return [k, vals.sort(compare).at(-1)];
        if (f === '$min') return [k, vals.sort(compare)[0]];
        if (f === '$first') return [k, vals[0]];
        if (f === '$push') return [k, vals];
        if (f === '$addToSet') return [k, vals.filter((v, i) => vals.findIndex((w) => same(v, w)) === i)];
        throw new Error(`memoryDb: accumulator ${f}`);
      })]));
    } else throw new Error(`memoryDb: stage ${op}`);
  }
  return rows;
}

mongoose.connection.db = { collection: (name) => new Collection(name), command: async () => ({ ok: 1 }) };
mongoose.connection.readyState = 1;

export function resetDb() { store.clear(); calls.length = 0; }
/** Raw stored documents of a collection, e.g. raw('users'). */
export const raw = (name) => new Collection(name).docs;
