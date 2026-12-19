import * as qp from '../../pkg/quadparse.js';
import { toolbar, body, warningsBar } from '../scene.js';

/// Browser for compiled QuakeC (progs.dat, v6):
/// function list with source files, per-function bytecode disassembly,
/// global/entity-field definitions, and the string table.
export class ProgsViewer {
  constructor(content, node) {
    this.node = node;
    const p = qp.parse_progs(node.buf);
    this.progs = p;
    this.summary = JSON.parse(p.summary_json());
    this.functions = JSON.parse(p.functions_json());
    this.globals = JSON.parse(p.globals_json());
    this.fields = JSON.parse(p.fields_json());

    const bar = toolbar(
      content,
      `${node.label} — QuakeC bytecode v${this.summary.version} · ${this.summary.numFunctions} functions`
    );
    this.bodyEl = body(content);
    warningsBar(content, '');

    const tabs = document.createElement('div');
    tabs.className = 'tabs';
    bar.appendChild(tabs);
    const mk = (id, label) => {
      const btn = document.createElement('button');
      btn.className = 'tab-btn';
      btn.textContent = label;
      btn.addEventListener('click', () => this.showTab(id));
      tabs.appendChild(btn);
      return btn;
    };
    this.tabBtns = {
      functions: mk('functions', `Functions (${this.functions.length})`),
      globals: mk('globals', `Globals (${this.globals.length})`),
      fields: mk('fields', `Entity fields (${this.fields.length})`),
      strings: mk('strings', 'Strings'),
    };
    this.tabBtns.functions.classList.add('active');

    this.panes = {};
    for (const id of ['functions', 'globals', 'fields', 'strings']) {
      const pane = document.createElement('div');
      pane.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;';
      pane.hidden = true;
      this.bodyEl.appendChild(pane);
      this.panes[id] = pane;
    }

    this.buildFunctions();
    this.buildDefs(this.panes.globals, this.globals);
    this.buildDefs(this.panes.fields, this.fields);
    this.buildStrings();
    this.showTab('functions');
  }

  buildFunctions() {
    const pane = this.panes.functions;
    const table = document.createElement('table');
    table.className = 'texture-table';
    table.innerHTML = `
      <thead><tr>
        <th>#</th><th>Function</th><th>Source file</th>
        <th class="num">Stmts</th><th class="num">Parms</th><th class="num">Locals</th>
      </tr></thead>`;
    const tb = document.createElement('tbody');
    this.functions.forEach((f, i) => {
      const tr = document.createElement('tr');
      tr.style.cursor = 'pointer';
      const builtin = f.firstStatement < 0;
      tr.innerHTML = `
        <td class="num">${i}</td>
        <td><strong></strong>${builtin ? ` <span class="badge">builtin #${-f.firstStatement}</span>` : ''}</td>
        <td></td>
        <td class="num">${builtin ? '—' : f.numStatements}</td>
        <td class="num">${f.numParms}</td>
        <td class="num">${f.locals}</td>`;
      tr.querySelector('td:nth-child(2) strong').textContent = f.name || '(unnamed)';
      tr.querySelector('td:nth-child(3)').textContent = f.file || '';
      tr.addEventListener('click', () => this.showDisasm(i, f, tr));
      tb.appendChild(tr);
    });
    table.appendChild(tb);
    pane.style.overflow = 'auto';
    pane.appendChild(table);
  }

  showDisasm(index, f, row) {
    // toggle: clicking the same row again hides the listing
    const existing = this.bodyEl.querySelector('.disasm-block');
    if (existing && existing.dataset.for == index) {
      existing.remove();
      return;
    }
    existing?.remove();
    let lines = [];
    try {
      lines = JSON.parse(this.progs.disasm_json(index));
    } catch (e) {
      lines = [{ op: `error: ${e.message}`, a: 0, b: 0, c: 0, addr: 0, sa: '', sb: '', sc: '' }];
    }
    const block = document.createElement('div');
    block.className = 'disasm-block';
    block.dataset.for = index;
    const head = document.createElement('div');
    head.className = 'disasm-head';
    head.textContent = `${f.file ? f.file + ' :: ' : ''}${f.name}() — ${lines.length} statements`;
    block.appendChild(head);
    for (const l of lines) {
      const line = document.createElement('div');
      const operands = [l.a, l.b, l.c];
      const syms = [l.sa, l.sb, l.sc];
      const os = operands
        .map((v, i) => (syms[i] ? `${v}<${syms[i]}>` : `${v}`))
        .join(', ');
      line.innerHTML = `<span class="da">${l.addr}</span> <span class="do">${l.op}</span> ${os}`;
      block.appendChild(line);
    }
    row.after(block);
  }

  buildDefs(pane, defs) {
    const table = document.createElement('table');
    table.className = 'texture-table';
    table.innerHTML = `
      <thead><tr><th>Name</th><th>Type</th><th class="num">Offset</th><th>Saved</th></tr></thead>`;
    const tb = document.createElement('tbody');
    for (const d of defs) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td></td><td>${d.typeName}</td><td class="num">${d.ofs}</td><td>${d.saved ? '✔' : ''}</td>`;
      tr.querySelector('td').textContent = d.name || '(unnamed)';
      tb.appendChild(tr);
    }
    table.appendChild(tb);
    pane.style.overflow = 'auto';
    pane.appendChild(table);
  }

  buildStrings() {
    const pane = this.panes.strings;
    const strings = JSON.parse(this.progs.strings_json());
    const list = document.createElement('div');
    list.className = 'log-list';
    list.style.columns = '3';
    for (const s of strings) {
      const row = document.createElement('div');
      row.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      row.textContent = s;
      list.appendChild(row);
    }
    pane.style.overflow = 'auto';
    pane.appendChild(list);
  }

  showTab(id) {
    for (const k of Object.keys(this.panes)) this.panes[k].hidden = k !== id;
    for (const k of Object.keys(this.tabBtns)) this.tabBtns[k].classList.toggle('active', k === id);
  }
}
