// A small, dependency-free JSON Schema (draft 2020-12 subset) validator.
//
// The CRRP schemas are ordinary JSON Schema documents; any conforming
// validator (ajv, jsonschema for Python, ...) can check records against them.
// This module exists so the reference implementation needs no third-party
// packages. Supported keywords: $ref (local "#/..." and registered absolute
// $id URIs, optionally with fragment), $defs, type, enum, const, properties,
// required, additionalProperties, patternProperties, propertyNames, items,
// prefixItems, minItems, maxItems, uniqueItems, minLength, maxLength, pattern,
// format (date, date-time, uri, email - lenient), minimum, maximum,
// exclusiveMinimum, exclusiveMaximum, allOf, anyOf, oneOf, not, if/then/else,
// minProperties, maxProperties, contains, dependentRequired.
// Unknown keywords (title, description, examples, $comment, ...) are ignored.

const FORMATS = {
  'date-time': (s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s) && !Number.isNaN(Date.parse(s)),
  date: (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')),
  uri: (s) => /^[a-zA-Z][a-zA-Z0-9+.-]*:[^\s]*$/.test(s),
  email: (s) => /^[^\s@]+@[^\s@]+$/.test(s),
};

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function typeMatches(v, t) {
  const actual = typeOf(v);
  if (t === 'number') return actual === 'number' || actual === 'integer';
  return actual === t;
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (typeof a === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]));
  }
  return false;
}

function pointerGet(doc, pointer) {
  if (pointer === '' || pointer === '#') return doc;
  const parts = pointer.replace(/^#?\//, '').split('/').map((p) => decodeURIComponent(p).replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur = doc;
  for (const p of parts) {
    if (cur == null || !(p in cur)) throw new Error(`Unresolvable $ref pointer: ${pointer}`);
    cur = cur[p];
  }
  return cur;
}

export class SchemaRegistry {
  constructor() { this.byId = new Map(); this.regexCache = new Map(); }

  add(schema) {
    if (!schema.$id) throw new Error('Schemas added to the registry need an $id');
    this.byId.set(schema.$id, schema);
    return this;
  }

  regex(src) {
    let r = this.regexCache.get(src);
    if (!r) { r = new RegExp(src, 'u'); this.regexCache.set(src, r); }
    return r;
  }

  resolve(ref, root) {
    if (ref.startsWith('#')) return { schema: pointerGet(root, ref), root };
    const [base, frag = ''] = ref.split('#');
    let target = this.byId.get(base);
    if (!target && root.$id) {
      // relative reference against the root's $id
      const resolved = new URL(base, root.$id).href;
      target = this.byId.get(resolved);
    }
    if (!target) throw new Error(`Unknown schema $ref: ${ref}`);
    return { schema: frag ? pointerGet(target, '#' + frag) : target, root: target };
  }

  validate(schemaOrId, data) {
    const schema = typeof schemaOrId === 'string' ? this.byId.get(schemaOrId) : schemaOrId;
    if (!schema) throw new Error(`Unknown schema: ${schemaOrId}`);
    const errors = [];
    this._v(schema, data, '', schema, errors, 0);
    return { valid: errors.length === 0, errors };
  }

  _v(s, d, path, root, errors, depth) {
    if (depth > 64) { errors.push({ path, message: 'schema recursion too deep' }); return; }
    if (s === true) return;
    if (s === false) { errors.push({ path, message: 'value not allowed' }); return; }
    if (s.$ref) {
      const { schema, root: r2 } = this.resolve(s.$ref, root);
      this._v(schema, d, path, r2, errors, depth + 1);
    }
    const err = (message) => errors.push({ path: path || '/', message });

    if (s.type !== undefined) {
      const types = Array.isArray(s.type) ? s.type : [s.type];
      if (!types.some((t) => typeMatches(d, t))) { err(`expected type ${types.join('|')}, got ${typeOf(d)}`); return; }
    }
    if (s.enum && !s.enum.some((e) => deepEqual(e, d))) err(`must be one of ${JSON.stringify(s.enum)}`);
    if (s.const !== undefined && !deepEqual(s.const, d)) err(`must equal ${JSON.stringify(s.const)}`);

    if (typeof d === 'string') {
      const len = [...d].length;
      if (s.minLength !== undefined && len < s.minLength) err(`shorter than ${s.minLength}`);
      if (s.maxLength !== undefined && len > s.maxLength) err(`longer than ${s.maxLength}`);
      if (s.pattern && !this.regex(s.pattern).test(d)) err(`does not match pattern ${s.pattern}`);
      if (s.format && FORMATS[s.format] && !FORMATS[s.format](d)) err(`not a valid ${s.format}`);
    }
    if (typeof d === 'number') {
      if (s.minimum !== undefined && d < s.minimum) err(`less than ${s.minimum}`);
      if (s.maximum !== undefined && d > s.maximum) err(`greater than ${s.maximum}`);
      if (s.exclusiveMinimum !== undefined && d <= s.exclusiveMinimum) err(`not greater than ${s.exclusiveMinimum}`);
      if (s.exclusiveMaximum !== undefined && d >= s.exclusiveMaximum) err(`not less than ${s.exclusiveMaximum}`);
    }
    if (Array.isArray(d)) {
      if (s.minItems !== undefined && d.length < s.minItems) err(`fewer than ${s.minItems} items`);
      if (s.maxItems !== undefined && d.length > s.maxItems) err(`more than ${s.maxItems} items`);
      if (s.uniqueItems) {
        for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++)
          if (deepEqual(d[i], d[j])) { err(`items ${i} and ${j} are not unique`); i = d.length; break; }
      }
      const pre = s.prefixItems || [];
      pre.forEach((ps, i) => { if (i < d.length) this._v(ps, d[i], `${path}/${i}`, root, errors, depth + 1); });
      if (s.items !== undefined) for (let i = pre.length; i < d.length; i++) this._v(s.items, d[i], `${path}/${i}`, root, errors, depth + 1);
      if (s.contains) {
        const ok = d.some((x) => { const e = []; this._v(s.contains, x, path, root, e, depth + 1); return e.length === 0; });
        if (!ok) err('no item matches "contains"');
      }
    }
    if (d && typeof d === 'object' && !Array.isArray(d)) {
      const keys = Object.keys(d);
      if (s.minProperties !== undefined && keys.length < s.minProperties) err(`fewer than ${s.minProperties} properties`);
      if (s.maxProperties !== undefined && keys.length > s.maxProperties) err(`more than ${s.maxProperties} properties`);
      for (const r of s.required || []) if (!(r in d)) err(`missing required property "${r}"`);
      if (s.dependentRequired) for (const [k, deps] of Object.entries(s.dependentRequired))
        if (k in d) for (const dep of deps) if (!(dep in d)) err(`"${k}" requires "${dep}"`);
      const props = s.properties || {};
      const pats = Object.entries(s.patternProperties || {});
      for (const k of keys) {
        const p = `${path}/${k}`;
        if (s.propertyNames) this._v(s.propertyNames, k, p, root, errors, depth + 1);
        let matched = false;
        if (k in props) { matched = true; this._v(props[k], d[k], p, root, errors, depth + 1); }
        for (const [re, ps] of pats) if (this.regex(re).test(k)) { matched = true; this._v(ps, d[k], p, root, errors, depth + 1); }
        if (!matched && s.additionalProperties !== undefined) {
          if (s.additionalProperties === false) err(`unexpected property "${k}"`);
          else this._v(s.additionalProperties, d[k], p, root, errors, depth + 1);
        }
      }
    }
    const sub = (schema) => { const e = []; this._v(schema, d, path, root, e, depth + 1); return e; };
    if (s.allOf) for (const a of s.allOf) this._v(a, d, path, root, errors, depth + 1);
    if (s.anyOf) {
      const results = s.anyOf.map(sub);
      if (!results.some((e) => e.length === 0)) {
        err('does not match any allowed alternative');
        // surface the closest alternative's errors to help implementers
        const best = results.reduce((a, b) => (b.length < a.length ? b : a));
        errors.push(...best.slice(0, 5));
      }
    }
    if (s.oneOf) {
      const results = s.oneOf.map(sub);
      const n = results.filter((e) => e.length === 0).length;
      if (n !== 1) {
        err(`must match exactly one alternative (matched ${n})`);
        if (n === 0) errors.push(...results.reduce((a, b) => (b.length < a.length ? b : a)).slice(0, 5));
      }
    }
    if (s.not && sub(s.not).length === 0) err('must not match the "not" schema');
    if (s.if) {
      const ok = sub(s.if).length === 0;
      if (ok && s.then) this._v(s.then, d, path, root, errors, depth + 1);
      if (!ok && s.else) this._v(s.else, d, path, root, errors, depth + 1);
    }
  }
}
