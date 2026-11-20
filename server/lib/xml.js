// DOM mínimo para XML de Office: lee y vuelve a escribir sin perder nada de lo que no se toca.
// Nodo elemento: { name, attrs: 'atributos tal cual', children: [], selfClosing }
// Nodo texto: { text: 'texto ya escapado tal cual estaba' }
// Otros (declaración, comentarios): { raw }

export function parseXml(src) {
  const root = { name: '#root', attrs: '', children: [] };
  const stack = [root];
  let i = 0;
  const top = () => stack[stack.length - 1];
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) { if (i < src.length) top().children.push({ text: src.slice(i) }); break; }
    if (lt > i) top().children.push({ text: src.slice(i, lt) });
    if (src.startsWith('<?', lt)) { const e = src.indexOf('?>', lt); top().children.push({ raw: src.slice(lt, e + 2) }); i = e + 2; continue; }
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt); top().children.push({ raw: src.slice(lt, e + 3) }); i = e + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) { const e = src.indexOf(']]>', lt); top().children.push({ raw: src.slice(lt, e + 3) }); i = e + 3; continue; }
    // Fin de etiqueta respetando comillas en atributos.
    let j = lt + 1;
    let quote = null;
    while (j < src.length) {
      const ch = src[j];
      if (quote) { if (ch === quote) quote = null; } else if (ch === '"' || ch === "'") quote = ch; else if (ch === '>') break;
      j++;
    }
    const inner = src.slice(lt + 1, j);
    i = j + 1;
    if (inner.startsWith('/')) {
      const name = inner.slice(1).trim();
      while (stack.length > 1 && top().name !== name) stack.pop();
      if (stack.length > 1) stack.pop();
      continue;
    }
    const selfClosing = inner.endsWith('/');
    const body = selfClosing ? inner.slice(0, -1) : inner;
    const m = /^([^\s/>]+)([\s\S]*)$/.exec(body);
    const node = { name: m[1], attrs: m[2] ?? '', children: [], selfClosing };
    top().children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

export function serializeXml(node) {
  if (node.text !== undefined) return node.text;
  if (node.raw !== undefined) return node.raw;
  if (node.name === '#root') return node.children.map(serializeXml).join('');
  if (node.selfClosing && node.children.length === 0) return `<${node.name}${node.attrs}/>`;
  return `<${node.name}${node.attrs}>${node.children.map(serializeXml).join('')}</${node.name}>`;
}

export const escText = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
export const unescText = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');

export const kids = (node, name) => (node?.children ?? []).filter((c) => c.name === name);
export const kid = (node, name) => (node?.children ?? []).find((c) => c.name === name) ?? null;

export function* walk(node) {
  yield node;
  for (const c of node.children ?? []) if (c.name) yield* walk(c);
}

export const findAll = (node, name) => [...walk(node)].filter((n) => n.name === name);

export function attr(node, name) {
  const m = new RegExp(`\\s${name.replace(':', '\\:')}="([^"]*)"`).exec(node?.attrs ?? '');
  return m ? unescText(m[1]) : null;
}

// Texto visible de un nodo (concatena w:t y respeta tabulaciones y saltos).
export function textOf(node) {
  let out = '';
  for (const n of walk(node)) {
    if (n.name === 'w:t') out += unescText(n.children.map((c) => c.text ?? '').join(''));
    else if (n.name === 'w:tab') out += ' ';
    else if (n.name === 'w:br' || n.name === 'w:cr') out += '\n';
    else if (n.name === 'w:p' && out && !out.endsWith('\n')) out += '\n';
  }
  return out.replace(/\n+$/, '');
}

export const el = (name, attrs = '', children = []) => ({ name, attrs, children, selfClosing: children.length === 0 });
export const txt = (text) => ({ text });
export const clone = (node) => JSON.parse(JSON.stringify(node));
