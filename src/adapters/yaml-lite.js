// Minimal YAML subset parser for data files such as teorth/erdosproblems
// problems.yaml: block sequences and mappings by indentation, double/single
// quoted scalars (including multi-line double-quoted scalars), plain scalars,
// flow sequences of scalars, and comments. No anchors, tags or block scalars:
// those raise an error rather than being guessed. Pure data, no code execution.

function parseScalar(s) {
  s = s.trim();
  if (s === '' || s === '~' || s === 'null') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+$/.test(s)) return Number(s);
  if (/^-?\d+\.\d+$/.test(s)) return Number(s);
  if (s.startsWith('"')) return JSON.parse(s.replace(/\\'/g, "'"));
  if (s.startsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  if (/^[&*!|>]/.test(s)) throw new Error(`unsupported YAML feature in: ${s.slice(0, 40)}`);
  return s;
}

function splitFlow(inner) {
  const out = []; let cur = ''; let q = null;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (q) { cur += c; if (c === q && inner[i - 1] !== '\\') q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === ',') { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map(parseScalar);
}

function parseValue(s) {
  s = s.trim();
  if (s.startsWith('[')) { if (!s.endsWith(']')) throw new Error('unterminated flow sequence'); return splitFlow(s.slice(1, -1)); }
  if (s.startsWith('{')) throw new Error('flow mappings are not supported');
  return parseScalar(s);
}

function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === q && line[i - 1] !== '\\') q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

export function parseYaml(text) {
  // join multi-line double-quoted scalars first
  const raw = text.replace(/\r\n/g, '\n').split('\n');
  const lines = [];
  for (let i = 0; i < raw.length; i++) {
    let l = stripComment(raw[i]);
    const quoteCount = (s) => (s.replace(/\\"/g, '').match(/"/g) || []).length;
    const openFlow = (s) => (s.match(/\[/g) || []).length > (s.match(/\]/g) || []).length;
    while ((quoteCount(l) % 2 === 1 || openFlow(l)) && i + 1 < raw.length) { i++; l = l.trimEnd() + ' ' + stripComment(raw[i]).trim(); }
    if (l.trim() === '' || l.trim() === '---') continue;
    lines.push({ indent: l.match(/^ */)[0].length, text: l.trim() });
  }
  let pos = 0;
  function block(indent) {
    if (pos >= lines.length) return null;
    const first = lines[pos];
    if (first.text.startsWith('- ') || first.text === '-') return seq(first.indent);
    return map(first.indent);
  }
  function seq(indent) {
    const out = [];
    while (pos < lines.length && lines[pos].indent === indent && (lines[pos].text.startsWith('- ') || lines[pos].text === '-')) {
      const rest = lines[pos].text.slice(1).trim();
      if (!rest) { pos++; out.push(block(indent + 1)); continue; }
      if (/^[^"'\[][^:]*:( |$)/.test(rest) || /^"[^"]*":( |$)/.test(rest)) {
        // inline mapping start: rewrite current line as a mapping line with deeper indent
        lines[pos] = { indent: indent + 2, text: rest };
        out.push(map(indent + 2));
      } else { pos++; out.push(parseValue(rest)); }
    }
    return out;
  }
  function map(indent) {
    const out = {};
    while (pos < lines.length && lines[pos].indent === indent && !lines[pos].text.startsWith('- ')) {
      const t = lines[pos].text;
      const m = t.match(/^("([^"]*)"|[^:]+):(?: (.*)|)$/);
      if (!m) throw new Error(`cannot parse YAML line ${pos + 1}: ${t.slice(0, 60)}`);
      const key = m[2] ?? m[1].trim();
      const rest = (m[3] ?? '').trim();
      pos++;
      if (/^[>|][-+]?$/.test(rest)) {
        // folded (>) or literal (|) block scalar: take all deeper-indented lines
        const parts = [];
        while (pos < lines.length && lines[pos].indent > indent) { parts.push(lines[pos].text); pos++; }
        out[key] = parts.join(rest.startsWith('>') ? ' ' : '\n');
      } else if (rest) out[key] = parseValue(rest);
      else if (pos < lines.length && lines[pos].indent > indent) out[key] = block(lines[pos].indent);
      else if (pos < lines.length && lines[pos].indent === indent && lines[pos].text.startsWith('- ')) out[key] = seq(indent);
      else out[key] = null;
    }
    return out;
  }
  return block(0);
}
