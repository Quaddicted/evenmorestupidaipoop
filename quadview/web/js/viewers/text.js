import { toolbar, body } from '../scene.js';

export class TextViewer {
  constructor(content, node, forceHex = false) {
    const ext = /\.([a-z0-9]+)$/i.exec(node.label)?.[1]?.toLowerCase() || '';
    const isText = !forceHex && ['txt', 'qc', 'ent', 'cfg', 'rc', 'scr', 'readme', 'map'].includes(ext);
    const isUtf8 = node.buf.every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 128) &&
      node.buf.length < 2_000_000;
    toolbar(content, `${node.label} (${fmt(node.size)})`);

    const b = body(content);
    if (isText && isUtf8) {
      const pre = document.createElement('pre');
      pre.className = 'text-view';
      pre.textContent = new TextDecoder().decode(node.buf);
      b.appendChild(pre);
    } else {
      const hex = document.createElement('div');
      hex.className = 'hex-view';
      const n = Math.min(node.buf.length, 4096);
      let out = '';
      for (let i = 0; i < n; i += 16) {
        const slice = node.buf.subarray(i, Math.min(i + 16, n));
        const hexPart = [...slice].map((x) => x.toString(16).padStart(2, '0')).join(' ');
        const asciiPart = [...slice].map((x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : '.')).join('');
        out += i.toString(16).padStart(8, '0') + '  ' + hexPart.padEnd(47) + '  ' + asciiPart + '\n';
      }
      hex.textContent = out + (node.buf.length > n ? `\n… (${fmt(node.size)} total, showing first 4 KB)` : '');
      b.appendChild(hex);
    }
  }
  dispose() {}
}

function fmt(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
