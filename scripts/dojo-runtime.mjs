#!/usr/bin/env node
/*
 * latex-dojo: typing drills for the math-snippets. This file is self-contained
 * and needs only Node. The problem bank is embedded below; "dojo.mjs init" and
 * "update" in the math-snippets repository rewrite the two constants.
 *
 *   node dojo.mjs new [--length short|medium|long] [--align center|left|right]
 *                     [--seed N] [--force]    write the drill files next to this script
 *   node dojo.mjs clear                       empty every practice area
 *   node dojo.mjs update [new-options]        git pull math-snippets, rebuild its
 *                                             snippets, refresh this file, then "new"
 *
 * Only drill-mixed.md depends on the seed; the per-domain files are the same on
 * every run. "new" keeps a drill file that already holds practice text unless
 * --force is given. A practice area is the $$ block that follows a line "Practice:".
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = /* @REPO */ '' /* @END */;
const BANK = /* @BANK */ [] /* @END */;

/* Bank item: d domain, k "b" basic or "c" compound, t title, y keys typed, o target. */

const NAMES = {
    core: 'Core',
    calculus: 'Calculus',
    sets: 'Sets and logic',
    'number-theory': 'Number theory',
    probability: 'Probability and statistics',
    security: 'Security (AES, SHA, ECDSA, TRNG)',
    engineering: 'Engineering mathematics',
    queueing: 'Queueing theory',
    'linear-algebra': 'Linear algebra',
};

/* chars: budget of target characters per problem; items: most items; min: smallest problem. */
const PRESETS = {
    short: { chars: 40, items: 4, min: 25, units: true },
    medium: { chars: 70, items: 6, min: 35, units: false },
    long: { chars: 150, items: 12, min: 80, units: false },
};

const ALIGN_HELP = {
    center: 'centered (no `&` needed)',
    left: 'left (type `&` at the start of every row)',
    right: 'right (type `&` at the end of every row, before the `\\\\`)',
};

export const block = s => s.replaceAll('<N>', '\n').replaceAll('<TAB>', '    ');
const keys = s => s.replaceAll('<S>', '␣').replaceAll('<T>', '⇥');
const isMulti = e => e.o.includes('<N>');
/* A basic unit is a bare command or a target of at most 10 characters; it is never a problem by itself. */
const isUnit = e => !isMulti(e) && (/^\\[A-Za-z]+$/.test(e.o) || e.o.length <= 10);
/* Drop a trailing parenthetical so that a key list shows a short label. */
const shortLabel = t => t.replace(/ \(.*$/, '');

function mulberry32(a) {
    return () => {
        a |= 0; a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/* Merge consecutive short items into problems; a problem below the minimum joins its neighbour. */
function group(list, p) {
    const kept = p.units ? list : list.filter(e => !isUnit(e));
    const out = [];
    let cur = null;
    for (const e of kept) {
        if (isMulti(e) || e.o.length > p.chars) { cur = null; out.push([e]); continue; }
        if (cur && cur.chars + e.o.length <= p.chars && cur.items.length < p.items) {
            cur.items.push(e);
            cur.chars += e.o.length;
        } else {
            cur = { items: [e], chars: e.o.length };
            out.push(cur.items);
        }
    }
    const size = g => g.reduce((a, e) => a + e.o.length, 0);
    for (let i = out.length - 1; i > 0; i--) {
        if (size(out[i]) < p.min && out[i].length < p.items && !out[i].some(isMulti) && !out[i - 1].some(isMulti)) {
            out[i - 1].push(...out[i]);
            out.splice(i, 1);
        }
    }
    return out;
}

function problem(n, title, items, align) {
    const env = align === 'center' ? 'gathered' : 'aligned';
    const single = items.length === 1;
    const lines = [`### ${n}. ${title}`, '', 'Target:', '', '$$'];
    if (single) {
        lines.push(block(items[0].o));
    } else {
        lines.push(`\\begin{${env}}`);
        items.forEach((e, i) => {
            const last = i === items.length - 1;
            lines.push((align === 'left' ? '& ' : '') + e.o + (align === 'right' ? ' &' : '') + (last ? '' : ' \\\\'));
        });
        lines.push(`\\end{${env}}`);
    }
    lines.push('$$', '', 'Keys:', '');
    let prev = '';
    items.forEach((e, i) => {
        if (single) { lines.push(`\`${keys(e.y)}\``); return; }
        const lab = shortLabel(e.t);
        lines.push(`${i + 1}. ${lab === prev ? '' : lab + ': '}\`${keys(e.y)}\``);
        prev = lab;
    });
    lines.push('', 'Practice:', '', '$$');
    if (single) lines.push('', '$$');
    else lines.push(`\\begin{${env}}`, '', `\\end{${env}}`, '$$');
    return lines.join('\n') + '\n';
}

const intro = (align, anyMulti) => 'Read the target, type it yourself inside the "Practice" `$$` block, then compare with the keys. `␣` is the space bar and `⇥` is Tab.\n' +
    (anyMulti ? `\nProblems with several items: end every item with \`\\\\\` to start a new row. Alignment: ${ALIGN_HELP[align]}.\n` : '');

/* All drill files for one set of options, as { fileName: text }. */
export function buildDrills(bank, { length = 'medium', align = 'center', seed = 2026 } = {}) {
    const p = PRESETS[length];
    if (!p) throw new Error(`unknown length: ${length}`);
    if (!ALIGN_HELP[align]) throw new Error(`unknown align: ${align}`);
    const files = {};
    const pool = [];
    for (const id of Object.keys(NAMES)) {
        const name = NAMES[id];
        const basic = bank.filter(e => e.d === id && e.k === 'b');
        const comp = bank.filter(e => e.d === id && e.k === 'c');
        const entries = [];
        let gi = 0;
        for (const g of group(basic, p)) {
            gi += g.length > 1 ? 1 : 0;
            entries.push({ title: g.length > 1 ? `${name}, set ${gi} (${g.length} items)` : g[0].t, items: g });
        }
        for (const c of comp) entries.push({ title: c.t, items: [c], compound: true });
        if (!entries.length) continue;
        const lines = [`# Practice: ${name}\n`, intro(align, entries.some(e => e.items.length > 1))];
        let n = 1;
        let section = '';
        for (const e of entries) {
            const want = e.compound ? '## Compound problems\n' : '## Basic problems\n';
            if (want !== section) { lines.push(want); section = want; }
            lines.push(problem(n++, e.title, e.items, align));
        }
        files[`drill-${id}.md`] = lines.join('\n');
        pool.push(...entries);
    }
    const rand = mulberry32(seed);
    const shuffled = [...pool];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const picked = shuffled.slice(0, 40);
    const mixed = [`# Practice: mixed (${picked.length} random problems)\n`, intro(align, picked.some(e => e.items.length > 1))];
    picked.forEach((e, i) => mixed.push(problem(i + 1, e.title, e.items, align)));
    files['drill-mixed.md'] = mixed.join('\n');
    return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.replace(/\n+$/, '\n')]));
}

/*
 * Practice areas. mapPractice calls fn(contentLines) for the $$ block after each
 * "Practice:" line and replaces the content. If the closing $$ was deleted, the block
 * ends at the next heading and the closing $$ is restored.
 */
const MARKER = 'Practice:';

function mapPractice(text, fn) {
    const lines = text.split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
        out.push(lines[i]);
        if (lines[i] !== MARKER) { i++; continue; }
        let j = i + 1;
        while (j < lines.length && lines[j] === '') { out.push(lines[j]); j++; }
        if (lines[j] !== '$$') { i = j; continue; }
        out.push('$$');
        j++;
        const content = [];
        while (j < lines.length && lines[j] !== '$$' && !lines[j].startsWith('#')) { content.push(lines[j]); j++; }
        out.push(...fn(content));
        out.push('$$');
        if (lines[j] === '$$') j++;
        else if (j < lines.length) out.push('');
        i = j;
    }
    return out.join('\n');
}

const SCAFFOLD = /^\\(begin|end)\{(gathered|aligned)\}$/;

export function isDirty(text) {
    let dirty = false;
    mapPractice(text, content => {
        if (content.some(l => l.trim() !== '' && !SCAFFOLD.test(l.trim()))) dirty = true;
        return content;
    });
    return dirty;
}

export function clearText(text) {
    return mapPractice(text, content => {
        const env = content.map(l => /^\\begin\{(gathered|aligned)\}$/.exec(l.trim())).find(Boolean);
        return env ? [`\\begin{${env[1]}}`, '', `\\end{${env[1]}}`] : [''];
    });
}

/* ------------------------------------------------------------ command line */
const here = path.dirname(fileURLToPath(import.meta.url));

function parse(argv) {
    const args = { _: [], flags: {} };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--force') args.flags.force = true;
        else if (argv[i].startsWith('--')) args.flags[argv[i].slice(2)] = argv[++i];
        else args._.push(argv[i]);
    }
    return args;
}

function die(msg) { console.error(msg); process.exit(1); }

function run(cmd, args, what) {
    const r = spawnSync(cmd, args, { stdio: 'inherit' });
    if (r.error || r.status !== 0) die(`failed: ${what}`);
}

function writeNew(flags) {
    const seed = flags.seed !== undefined ? Number(flags.seed) : (Date.now() & 0x7fffffff);
    const files = buildDrills(BANK, { length: flags.length, align: flags.align, seed });
    let written = 0;
    for (const [name, text] of Object.entries(files)) {
        const dest = path.join(here, name);
        if (!flags.force && fs.existsSync(dest) && isDirty(fs.readFileSync(dest, 'utf8'))) {
            console.log(`kept ${name} (it holds practice text; run clear first, or pass --force)`);
            continue;
        }
        fs.writeFileSync(dest, text);
        written++;
    }
    console.log(`wrote ${written} drill files (length ${flags.length ?? 'medium'}, align ${flags.align ?? 'center'})`);
}

function clearAll() {
    const names = fs.readdirSync(here).filter(f => /^drill-.*\.md$/.test(f));
    for (const f of names) {
        const dest = path.join(here, f);
        const before = fs.readFileSync(dest, 'utf8');
        const after = clearText(before);
        if (after !== before) fs.writeFileSync(dest, after);
        console.log(`${after === before ? 'already empty' : 'cleared'}: ${f}`);
    }
}

function update(argv) {
    if (!REPO || !fs.existsSync(REPO)) die(`math-snippets not found: ${REPO || '(not recorded)'}`);
    const remote = spawnSync('git', ['-C', REPO, 'remote'], { encoding: 'utf8' });
    if (remote.status === 0 && remote.stdout.trim()) run('git', ['-C', REPO, 'pull', '--ff-only'], 'git pull');
    else console.log('math-snippets has no remote, skipping git pull');
    run(process.execPath, [path.join(REPO, 'scripts', 'build.mjs')], 'rebuild the snippets');
    run(process.execPath, [path.join(REPO, 'scripts', 'dojo.mjs'), 'refresh', '--target', here], 'refresh latex-dojo');
    run(process.execPath, [path.join(here, 'dojo.mjs'), 'new', ...argv], 'regenerate the drills');
    console.log('\nRun "HyperSnips: Reload Snippets" in VS Code so the new snippets take effect.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const a = parse(process.argv.slice(2));
    const cmd = a._[0];
    if (cmd === 'new') writeNew(a.flags);
    else if (cmd === 'clear') clearAll();
    else if (cmd === 'update') update(process.argv.slice(3));
    else {
        console.log('usage: node dojo.mjs new [--length short|medium|long] [--align center|left|right] [--seed N] [--force]');
        console.log('       node dojo.mjs clear');
        console.log('       node dojo.mjs update [options of new]');
    }
}
