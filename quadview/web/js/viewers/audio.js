import { toolbar, body } from '../scene.js';

const MIME = {
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  mp3: 'audio/mpeg',
  aiff: 'audio/aiff',
};

export class AudioViewer {
  constructor(content, node) {
    const ext = /\.([a-z0-9]+)$/i.exec(node.label)?.[1]?.toLowerCase() || '';
    const mime = MIME[ext] || 'audio/mpeg';
    toolbar(content, `${node.label} (${ext || 'audio'})`);

    const b = body(content);
    const wrap = document.createElement('div');
    wrap.className = 'img-view';

    const blob = new Blob([node.buf], { type: mime });
    const url = URL.createObjectURL(blob);
    this.url = url;

    const audio = document.createElement('audio');
    audio.controls = true;
    audio.src = url;
    audio.style.width = '600px';
    audio.style.maxWidth = '90%';
    wrap.appendChild(audio);

    const m = document.createElement('div');
    m.className = 'img-meta';
    m.textContent = `${node.label} — ${fmt(node.size)}, decoded by your browser`;
    wrap.appendChild(m);
    b.appendChild(wrap);

    audio.addEventListener('error', () => {
      m.textContent = `${node.label} — your browser could not decode this audio format (${ext})`;
    });
  }
  dispose() {
    if (this.url) URL.revokeObjectURL(this.url);
  }
}

function fmt(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
