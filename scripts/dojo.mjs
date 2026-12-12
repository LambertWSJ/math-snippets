/*
 * Create or refresh a latex-dojo folder: the typing drills, a cheat sheet and one
 * self-contained script (dojo.mjs) that holds the problem bank. Node only.
 *
 *   node scripts/dojo.mjs init [--out DIR] [--length L] [--align A]
 *       creates DIR/latex-dojo (DIR defaults to the current directory) and writes
 *       the drill files into it
 *   node scripts/dojo.mjs refresh --target DIR
 *       rewrites DIR/dojo.mjs and DIR/cheatsheet.md only (used by "dojo.mjs update")
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadExamples } from './examples.mjs';
import { loadCompound } from './drills.mjs';
import { buildCheatsheet } from './cheatsheet.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

/* The problem bank: basic items from the verified examples, plus the compound drills. */
export function buildBank() {
    const examples = loadExamples(path.join(root, 'src'));
    /* Practice happens in display math, so a display example replaces its inline twin. */
    const hasDisplay = e => examples.some(x => x.kind === 'exd' && x.snippet === e.snippet && x.typed === e.typed);
    const bank = [];
    for (const e of examples) {
        if (e.desc.startsWith('Greek letter') || e.typed === e.out) continue;
        if (e.kind === 'exi' && hasDisplay(e)) continue;
        bank.push({ d: e.domain, k: 'b', t: e.desc, y: e.typed, o: e.out });
    }
    for (const c of loadCompound(root)) bank.push({ d: c.domain, k: 'c', t: c.title, y: c.typed, o: c.out });
    return bank;
}

/* The runtime file with this repository's path and the problem bank filled in. */
export function runtimeSource() {
    const template = fs.readFileSync(path.join(here, 'dojo-runtime.mjs'), 'utf8');
    const bank = '[\n' + buildBank().map(e => '    ' + JSON.stringify(e)).join(',\n') + '\n]';
    return template
        .replace(/\/\* @REPO \*\/[\s\S]*?\/\* @END \*\//, () => `/* @REPO */ ${JSON.stringify(root)} /* @END */`)
        .replace(/\/\* @BANK \*\/[\s\S]*?\/\* @END \*\//, () => `/* @BANK */ ${bank} /* @END */`);
}

function writeFolder(dir) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'dojo.mjs'), runtimeSource());
    fs.writeFileSync(path.join(dir, 'cheatsheet.md'), buildCheatsheet());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const argv = process.argv.slice(2);
    const cmd = argv[0];
    const opt = name => { const i = argv.indexOf(`--${name}`); return i > 0 ? argv[i + 1] : undefined; };
    if (cmd === 'init') {
        const dir = path.join(path.resolve(opt('out') ?? process.cwd()), 'latex-dojo');
        writeFolder(dir);
        const passthrough = ['length', 'align', 'seed'].flatMap(n => (opt(n) !== undefined ? [`--${n}`, opt(n)] : []));
        const r = spawnSync(process.execPath, [path.join(dir, 'dojo.mjs'), 'new', ...passthrough], { stdio: 'inherit' });
        console.log(`\nlatex-dojo created: ${dir}`);
        console.log('  practice: open a drill-*.md file in VS Code, turn on the preview, type inside the Practice $$ block');
        console.log('  clear:    node latex-dojo/dojo.mjs clear');
        console.log('  update:   node latex-dojo/dojo.mjs update');
        process.exit(r.status ?? 1);
    } else if (cmd === 'refresh' && opt('target')) {
        writeFolder(path.resolve(opt('target')));
    } else {
        console.log('usage: node scripts/dojo.mjs init [--out DIR] [--length short|medium|long] [--align center|left|right]');
    }
}
