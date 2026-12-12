/*
 * Design and safety gates that do not belong to a single example.
 *
 *   1. coverage     every snippet has a description and at least one example;
 *                   snippets with numbered tab stops end in $0
 *   2. triggers     no duplicates, no trigger ending in a bracket or quote
 *                   (editor auto-closing turns the keystroke into a 2-char edit),
 *                   word triggers are short
 *   3. hand typing  valid LaTeX typed by hand, and hex / curve-name constants,
 *                   come out unchanged (corpus/*.txt), in markdown and LaTeX files
 *   4. regex cost   no trigger regex is slow on adversarial 1500-character lines
 *   5. review aids  typo neighbours (triggers one edit apart) and keystroke
 *                   savings are listed; they do not fail the run
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSnippets, Sim, wordOf } from './engine.mjs';
import { loadGrammars } from './grammars.mjs';
import { loadExamples } from './examples.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
Sim.scopesAt = await loadGrammars();
const snippets = parseSnippets(fs.readFileSync(path.join(root, 'hsnips', 'markdown.hsnips'), 'utf8'));

let failures = 0;
const fail = msg => { failures++; console.log('FAIL ' + msg); };
const note = msg => console.log('note: ' + msg);

/* ------------------------------------------------------------ source scan */
const srcDir = path.join(root, 'src');
const infos = [];
for (const file of fs.readdirSync(srcDir).filter(f => f.endsWith('.hsnips')).sort()) {
    const lines = fs.readFileSync(path.join(srcDir, file), 'utf8').split(/\r?\n/);
    let examples = 0;
    for (let i = 0; i < lines.length; i++) {
        /* "#@ noex <reason>" exempts a snippet whose output cannot be a fixed example */
        if (/^#@ (ex|exi|exd|noex) /.test(lines[i])) examples++;
        if (!lines[i].startsWith('snippet')) continue;
        const body = [];
        for (let j = i + 1; j < lines.length && !lines[j].startsWith('endsnippet'); j++) body.push(lines[j]);
        infos.push({ file, line: i + 1, header: lines[i], examples, body: body.join('\n') });
        examples = 0;
    }
}

for (const s of infos) {
    const where = `${s.file}:${s.line}`;
    if (!/"[^"]+"/.test(s.header)) fail(`${where} snippet has no description`);
    if (s.examples === 0) fail(`${where} snippet has no "#@ ex" example: ${s.header.slice(0, 60)}`);
    const numbered = /\$\{?[1-9]/.test(s.body);
    const hasFinal = /\$\{?0\b|\$0/.test(s.body);
    if (numbered && !hasFinal) fail(`${where} has tab stops but no $0 (cursor would stay inside the construct)`);
}
/* The repository is published in English only: no CJK text in any file that is shipped. */
{
    const cjk = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/;
    const roots = ['src', 'scripts', 'drills', 'corpus'].map(d => path.join(root, d));
    const files = ['README.md', 'LICENSE', 'package.json', '.gitignore'].map(f => path.join(root, f)).filter(f => fs.existsSync(f));
    const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
        (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    for (const dir of roots) if (fs.existsSync(dir)) files.push(...walk(dir));
    let scanned = 0;
    for (const f of files) {
        scanned++;
        fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
            if (cjk.test(line)) fail(`${path.relative(root, f)}:${i + 1} contains non-English text: ${line.trim().slice(0, 60)}`);
        });
    }
    console.log(`english only: ${scanned} files scanned`);
}
console.log(`coverage: ${infos.length} snippets, all with description and example`);

/* ------------------------------------------------------------ trigger rules */
const seen = new Map();
for (const sn of snippets) {
    const key = sn.trigger ? `literal ${sn.trigger}` : `regex ${sn.regexp.source}`;
    if (seen.has(key)) fail(`duplicate trigger: ${key.slice(0, 80)}`);
    seen.set(key, sn);
    if (sn.trigger && /[(\[{<"'`$]$/.test(sn.trigger)) {
        fail(`trigger "${sn.trigger}" ends in an opening bracket or quote; auto-closing would block it`);
    }
    /* markdown auto-closes "<" to "<>": a trigger containing "<" would leave a stray ">" behind */
    if (sn.trigger && sn.trigger.includes('<')) fail(`trigger "${sn.trigger}" contains "<" (markdown auto-closes it to "<>")`);
    if (sn.trigger && /\s/.test(sn.trigger)) fail(`trigger "${sn.trigger}" contains whitespace`);
}
const words = snippets.map(wordOf).filter(Boolean);
for (const w of words) {
    if (w.length > 8) fail(`word trigger "${w}" is longer than 8 characters`);
}
const long = words.filter(w => w.length > 6);
if (long.length) note(`word triggers longer than 6 characters: ${long.join(' ')}`);

/* Hand-typed ASCII: triggers must not need a character the IME turns into full-width. */
for (const sn of snippets) {
    const t = sn.trigger ?? '';
    if (/[^\x20-\x7e]/.test(t)) fail(`trigger "${t}" contains a non-ASCII character`);
}

/* ------------------------------------------------------------ hand typing */
function readCorpus(name) {
    return fs.readFileSync(path.join(root, 'corpus', name), 'utf8').split('\n').filter(l => l.trim());
}
let corpusChars = 0;
for (const [name, lines] of [['handtyped.txt', readCorpus('handtyped.txt')], ['hex.txt', readCorpus('hex.txt')]]) {
    for (const lang of ['markdown', 'latex']) {
        for (const line of lines) {
            const sim = new Sim(snippets, { inMath: true, lang });
            for (let i = 0; i < line.length; i++) {
                sim.typeChar(line[i]);
                corpusChars++;
                if (sim.lastExpanded) {
                    const trig = sim.lastExpanded.trigger || wordOf(sim.lastExpanded) || sim.lastExpanded.regexp.source.slice(0, 50);
                    fail(`corpus/${name} [${lang}]: "${trig}" fired while typing ...${JSON.stringify(line.slice(Math.max(0, i - 24), i + 1))}`);
                    break;
                }
            }
        }
    }
}
console.log(`hand typing: ${corpusChars} keystrokes of LaTeX and hex constants left untouched`);

/* ------------------------------------------------------------ regex cost */
const adversarial = [
    'a'.repeat(1500),
    '('.repeat(750),
    '\\text{'.repeat(250),
    '{'.repeat(750) + 'x',
    'x_{'.repeat(375),
    '1/'.repeat(750),
    ('(a+b)').repeat(300) + '/',
    '\\alpha'.repeat(250),
    '$'.repeat(100) + '0x' + 'F'.repeat(1000),
    '\\text{' + 'ab {c} '.repeat(200),
    ';'.repeat(1500),
];
let worst = { ms: 0, what: '' };
for (const sn of snippets) {
    if (!sn.regexp) continue;
    for (const line of adversarial) {
        const t0 = process.hrtime.bigint();
        sn.regexp.exec(line);
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        if (ms > worst.ms) worst = { ms, what: `${sn.regexp.source.slice(0, 60)} on ${JSON.stringify(line.slice(0, 12))}...` };
        if (ms > 10) fail(`regex is slow (${ms.toFixed(1)} ms) on a ${line.length}-char line (limit 10 ms): ${sn.regexp.source.slice(0, 80)}`);
    }
}
console.log(`regex cost: worst case ${worst.ms.toFixed(2)} ms`);

/* ------------------------------------------------------------ review aids */
function distance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
    }
    return d[a.length][b.length];
}
const byWord = new Map();
for (const sn of snippets) {
    const w = wordOf(sn);
    if (w) byWord.set(w, sn);
}
const names = [...byWord.keys()].filter(w => w.length >= 3);
const near = [];
for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
        if (distance(names[i], names[j]) === 1) near.push(`${names[i]}/${names[j]}`);
    }
}
note(`typo neighbours (one edit apart, review if either is mistyped often): ${near.length ? near.join(' ') : 'none'}`);

const examples = loadExamples(srcDir).filter(e => !e.out.includes('<N>'));
const keys = s => s.replace(/<[TS]>/g, '#').length;
const losing = examples.filter(e => keys(e.typed) >= e.out.length);
if (losing.length) {
    note(`examples where typing is not shorter than the result (${losing.length}): ` +
        losing.slice(0, 12).map(e => JSON.stringify(e.typed)).join(' '));
}
const ratio = examples.reduce((a, e) => a + e.out.length / keys(e.typed), 0) / examples.length;
note(`average result length / keystrokes over ${examples.length} examples: ${ratio.toFixed(2)}x`);

console.log(failures ? `\n${failures} lint failure(s)` : '\nlint passed');
process.exit(failures ? 1 : 0);
