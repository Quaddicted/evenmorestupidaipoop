// progs.dat (QuakeC bytecode) inspector: function list + statement disassembly

import { parseProgs, ProgsInfo, ProgsFunction } from './wasm';

// QuakeC opcode names (pr_comp.h order)
const OPNAMES = [
  'DONE', 'MUL_F', 'MUL_V', 'MUL_FV', 'MUL_VF', 'DIV', 'ADD_F', 'ADD_V', 'SUB_F', 'SUB_V',
  'EQ_F', 'EQ_V', 'EQ_S', 'EQ_E', 'EQ_FNC', 'NE_F', 'NE_V', 'NE_S', 'NE_E', 'NE_FNC',
  'LE', 'GE', 'LT', 'GT', 'LOAD_F', 'LOAD_V', 'LOAD_S', 'LOAD_ENT', 'LOAD_FLD', 'LOAD_FNC',
  'ADDRESS', 'STORE_F', 'STORE_V', 'STORE_S', 'STORE_ENT', 'STORE_FLD', 'STORE_FNC',
  'RETURN', 'NOT_F', 'NOT_V', 'NOT_S', 'NOT_ENT', 'NOT_FNC', 'IF', 'IFNOT', 'CALL0',
  'CALL1', 'CALL2', 'CALL3', 'CALL4', 'CALL5', 'CALL6', 'CALL7', 'CALL8', 'STATE',
  'GOTO', 'AND', 'OR', 'BITAND', 'BITOR',
];

// how each opcode uses a/b/c (for readable disassembly)
const OP_TYPES: Record<string, string> = {};
for (let i = 0; i <= 7; i++) OP_TYPES[String(i)] = 'fff';
OP_TYPES['GOTO'] = 'a--';

export class ProgsViewer {
  async render(container: HTMLElement, data: Uint8Array, name: string) {
    const { json, bin } = await parseProgs(data);
    if (json.error) {
      container.innerHTML = `<div class="errbox">progs error: ${json.error}</div>`;
      return;
    }
    const statements = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    const numStatements = json.numStatements;

    // find function end: next function's firstStatement, or end of statements
    const functions = json.functions.filter(f => f.firstStatement >= 0)
      .sort((a, b) => a.firstStatement - b.firstStatement);

    const disasm = (fn: ProgsFunction): string => {
      const idx = functions.findIndex(f => f === fn);
      const end = idx + 1 < functions.length ? functions[idx + 1].firstStatement : numStatements;
      const lines: string[] = [];
      lines.push(`// ${fn.name}()  [${fn.file || '?'}]  locals=${fn.locals} numparms=${fn.numparms}`);
      for (let i = fn.firstStatement; i < end && i < numStatements; i++) {
        const o = i * 8;
        const op = statements.getUint16(o, true);
        const a = statements.getInt16(o + 2, true);
        const b = statements.getInt16(o + 4, true);
        const c = statements.getInt16(o + 6, true);
        const opname = OPNAMES[op] ?? `OP_${op}`;
        const g = (v: number) => (v < 0 ? `g[${v}]` : `g${v}`);
        let text: string;
        switch (op) {
          case 43: case 44: // IF / IFNOT
            text = `${opname} ${g(a)} -> ${i + b + 1}`; break;
          case 54:         // GOTO
            text = `GOTO -> ${i + a + 1}`; break;
          case 0:          // DONE
            text = 'DONE'; break;
          case 36:         // RETURN
            text = `RETURN ${g(a)}`; break;
          case 46: case 47: case 48: case 49: case 50: case 51: case 52: case 53: case 45:
            text = `${opname} ${g(a)}(${b ? `${b - 4}, ` : ''}${c})`; break;
          default: {
            void OP_TYPES; void b; void c;
            text = `${opname.padEnd(8)} ${g(a)}, ${g(b)}${c !== 0 ? `, ${g(c)}` : ''}`;
          }
        }
        lines.push(`${String(i).padStart(5)}: ${text}`);
      }
      return lines.join('\n');
    };

    const builtins = json.builtinFunctions;
    container.innerHTML = `
      <div class="viewer-title">${name}</div>
      <div class="viewer-sub">QuakeC bytecode (progs v${json.version}) — crc ${json.crc},
        ${json.numFunctions} functions (${builtins.length} builtins),
        ${json.numStatements} statements, ${json.numGlobals} globals,
        ${json.numFieldDefs} field defs, entity size ${json.entityFields} fields</div>
      <div style="display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap">
        <div style="min-width:240px;max-height:70vh;overflow:auto;flex:1">
          <input id="progs-search" type="text" placeholder="filter functions…" style="width:100%;padding:6px 8px;margin-bottom:6px;background:var(--bg3);color:var(--fg);border:1px solid var(--border);border-radius:4px" />
          <div id="progs-list" style="max-height:60vh;overflow:auto"></div>
        </div>
        <pre id="progs-disasm" class="txtviewer" style="flex:2;min-width:300px"></pre>
      </div>`;

    const listEl = container.querySelector('#progs-list') as HTMLElement;
    const disasmEl = container.querySelector('#progs-disasm') as HTMLElement;
    const searchEl = container.querySelector('#progs-search') as HTMLInputElement;

    const functionMap = new Map<number, ProgsFunction>();
    for (const f of json.functions) functionMap.set(f.index, f);

    const buildList = (filter: string) => {
      listEl.innerHTML = '';
      const frag = document.createDocumentFragment();
      for (const f of json.functions) {
        if (filter && !f.name.toLowerCase().includes(filter)) continue;
        const row = document.createElement('div');
        row.className = 'fentry';
        row.innerHTML = `<span class="icon qc">ƒ</span><span class="name">${f.name || '(unnamed)'}</span>
          <span class="size">${f.firstStatement < 0 ? `builtin #${-f.firstStatement}` : f.file || ''}</span>`;
        row.addEventListener('click', () => {
          disasmEl.textContent = f.firstStatement < 0
            ? `// ${f.name} is builtin #${-f.firstStatement} (implemented in the engine, no bytecode)`
            : disasm(f);
          listEl.querySelectorAll('.fentry.active').forEach(e => e.classList.remove('active'));
          row.classList.add('active');
        });
        frag.appendChild(row);
      }
      listEl.appendChild(frag);
    };
    buildList('');
    searchEl.addEventListener('input', () => buildList(searchEl.value.toLowerCase()));

    // show the first real function by default
    const first = json.functions.find(f => f.firstStatement > 0);
    if (first) {
      disasmEl.textContent = disasm(first);
    }
    void functionMap;
  }
}
