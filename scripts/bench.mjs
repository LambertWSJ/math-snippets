/*
 * Per-keystroke latency of the real HyperSnips + HyperScopes code paths.
 *
 * For every typed character the editor does, in this order:
 *   1. HyperScopes re-tokenizes the edited line   (DocumentController.applyChanges)
 *   2. HyperSnips matches the automatic snippets  (getCompletions, 'automatic')
 *   3. on a match, HyperSnips expands the snippet (generator + snippet layout)
 * This script drives those exact functions from the installed extensions with
 * VS Code's real grammars and a fake document, and reports percentiles.
 * It cannot see editor-to-extension IPC or the final text edit; those are
 * outside the extension code and are reported as not measured.
 *
 * Usage: node scripts/bench.mjs [snippetMultiplier]
 */
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { findHsnipsExtension } from './hsnips-ext.mjs';
import { loadGrammars } from './grammars.mjs';
import { loadExamples } from './examples.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hsnipsDir = findHsnipsExtension();
const hscopesDir = path.join(path.dirname(hsnipsDir),
    fs.readdirSync(path.dirname(hsnipsDir)).filter(d => d.startsWith('draivin.hscopes-')).sort().at(-1));

/* ---------------------------------------------------------------- vscode stand-in */
class Position {
    constructor(line, character) { this.line = line; this.character = character; }
    translate(dl = 0, dc = 0) { return new Position(this.line + dl, this.character + dc); }
}
class Range {
    constructor(a, b, c, d) {
        if (typeof a === 'number') { this.start = new Position(a, b); this.end = new Position(c, d); }
        else { this.start = a; this.end = b; }
    }
    get isEmpty() { return this.start.line === this.end.line && this.start.character === this.end.character; }
}
class SnippetString {
    constructor(value = '') { this.value = value; }
    appendText(s) { this.value += s.replace(/[$}\\]/g, '\\$&'); return this; }
}
class CompletionItem { constructor(label) { this.label = label; } }

let hscopesApi = null;
const vscodeMock = {
    Position, Range, SnippetString, CompletionItem,
    extensions: { getExtension: id => (id === 'draivin.hscopes' ? { exports: hscopesApi } : undefined) },
    workspace: { getConfiguration: () => ({ get: () => 20 }) },
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
    return request === 'vscode' ? vscodeMock : originalLoad.call(this, request, ...rest);
};

const { parse } = require(path.join(hsnipsDir, 'out', 'parser.js'));
const { getCompletions } = require(path.join(hsnipsDir, 'out', 'completion.js'));
const { HSnippetUtils } = require(path.join(hsnipsDir, 'out', 'hsnippetUtils.js'));
const { getSnippetLayout } = require(path.join(hsnipsDir, 'out', 'snippetLayout.js'));
const { DocumentController } = require(path.join(hscopesDir, 'out', 'src', 'document.js'));

const scopesAt = await loadGrammars();
const grammar = scopesAt.byLang.markdown;

/* ---------------------------------------------------------------- fake document */
function makeDoc(lines) {
    const doc = {
        languageId: 'markdown', version: 1, isClosed: false,
        get lineCount() { return lines.length; },
        lineAt: i => ({ text: lines[i] }),
        validatePosition: p => {
            const line = Math.min(p.line, lines.length - 1);
            return new Position(line, Math.min(p.character, lines[line].length));
        },
        getText: r => lines[r.start.line].slice(r.start.character, r.end.character),
        getWordRangeAtPosition: p => {
            const text = lines[p.line];
            let s = p.character;
            while (s > 0 && /\w/.test(text[s - 1])) s--;
            return s === p.character ? undefined : new Range(p.line, s, p.line, p.character);
        },
    };
    return doc;
}

function buildCorpus(size) {
    const lines = [];
    for (let i = 0; i < size; i++) {
        if (i % 40 === 0) lines.push(`## Section ${i / 40}`);
        else if (i % 41 === 7) lines.push('```c');
        else if (i % 41 === 8) lines.push('int x = a * b;');
        else if (i % 41 === 9) lines.push('```');
        else if (i % 5 === 3) lines.push(`- the bound $T_${i} \\le \\frac{n}{2}$ holds for all inputs.`);
        else lines.push(`The scheduler picks the next runnable task from the red-black tree, line ${i}.`);
    }
    return lines;
}

/* ---------------------------------------------------------------- measurement */
const now = () => Number(process.hrtime.bigint()) / 1e6;
const stats = a => {
    const s = [...a].sort((x, y) => x - y);
    const q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    return { n: s.length, mean: s.reduce((x, y) => x + y, 0) / s.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: s.at(-1) };
};
const fmt = x => x.toFixed(3).padStart(7);
const row = (name, st) => console.log(`  ${name.padEnd(28)} n=${String(st.n).padStart(5)}  mean ${fmt(st.mean)}  p50 ${fmt(st.p50)}  p95 ${fmt(st.p95)}  p99 ${fmt(st.p99)}  max ${fmt(st.max)}  ms`);

function expandCost(snippet, groups) {
    const utils = new HSnippetUtils();
    const t = new Proxy([...snippet.initialTabstops], {
        get: (target, key, rcv) => (typeof key === 'string' && /^\d+$/.test(key) ? target[Number(key)] ?? '' : Reflect.get(target, key, rcv)),
    });
    const result = snippet.generator(t, groups, '', '', utils);
    result[1] = result[1].map(b => HSnippetUtils.format(b, utils, true));
    return getSnippetLayout(result).text;
}

/* ---------------------------------------------------------------- run */
const check = process.argv.includes('--check');
const multiplier = Number(process.argv.find(a => /^\d+$/.test(a)) ?? 1);
let budgetFailures = 0;
const budget = (ok, msg) => { if (!ok) { budgetFailures++; console.log('FAIL budget: ' + msg); } };
const t0 = now();
const base = parse(fs.readFileSync(path.join(root, 'hsnips', 'markdown.hsnips'), 'utf8'));
const parseMs = now() - t0;
const sorted = [...base].sort((a, b) => b.priority - a.priority);
let automatic = sorted.filter(s => s.automatic);
const baseAuto = automatic.length;
/* Extra copies model a larger snippet set: they cost the same as real ones that do not match. */
automatic = Array.from({ length: multiplier }, () => automatic).flat();

console.log(`snippets: ${base.length} total, ${baseAuto} automatic x${multiplier} = ${automatic.length} scanned per keystroke; parse ${parseMs.toFixed(1)} ms (once, at activation)`);

const examples = loadExamples(path.join(root, 'src'));
/*
 * Environments (\begin{...}) may expand over several lines, which would need real line
 * splitting in the one-line fake document; skip them. Display-only examples are skipped too.
 */
const mathSeqs = examples
    .filter(e => e.kind !== 'exd' && !e.out.includes('<N>') && !e.out.includes('\\begin{'))
    .map(e => e.typed.replaceAll('<S>', ' ').replaceAll('<T>', ''));
const proseText = 'We show that the runnable task with the smallest virtual runtime is picked first, and then charged.';

for (const size of check ? [3000] : [300, 3000]) {
    const lines = buildCorpus(size);
    const doc = makeDoc(lines);
    const tc = now();
    const ctrl = new DocumentController(doc, grammar);
    while (ctrl.dirty.length) await new Promise(r => setImmediate(r));
    const coldMs = now() - tc;
    hscopesApi = {
        getScopeAtResult(document, position) {
            const token = ctrl.getCachedScopeAt(position);
            if (token === undefined) return { status: 'pending' };
            if (token === null) return { status: 'no-grammar' };
            return { status: 'ready', token };
        },
    };

    const mid = Math.floor(size / 2) | 1;
    const tokenize = [], match = [], expand = [], whole = [];
    let pending = 0, expansions = 0, strokes = 0;

    const apply = (li, startCol, endCol, text) => {
        const old = lines[li];
        lines[li] = old.slice(0, startCol) + text + old.slice(endCol);
        doc.version++;
        ctrl.applyChanges([{ range: { start: { line: li, character: startCol }, end: { line: li, character: endCol } }, rangeOffset: 0, text }]);
    };

    /* Replace a whole line through the normal change path so the cache stays truthful. */
    const setLine = (li, text) => apply(li, 0, lines[li].length, text);

    const typeSeq = async (li, seq) => {
        for (const ch of seq) {
            const col = lines[li].length;
            const a = now();
            apply(li, col, col, ch);
            const b = now();
            const pos = new Position(li, col + 1);
            const c = getCompletions(doc, pos, automatic, 'automatic');
            const d = now();
            tokenize.push(b - a);
            match.push(d - b);
            let total = d - a;
            if (c) {
                const e = now();
                const text = expandCost(c.snippet, c.groups);
                const f = now();
                apply(li, c.range.start.character, pos.character, text);
                const g = now();
                expand.push(f - e);
                tokenize.push(g - f);
                total += g - e;
                expansions++;
            }
            if (hscopesApi.getScopeAtResult(doc, new Position(li, lines[li].length)).status === 'pending') {
                pending++;
                if (process.env.BENCH_DEBUG && pending < 4) console.log('pending seq', JSON.stringify(seq), 'text', JSON.stringify(lines[li]), 'at line', li, 'dirty', JSON.stringify(ctrl.dirty), 'ctrlVersion', ctrl.version, 'docVersion', doc.version, 'char', JSON.stringify(ch));
            }
            whole.push(total);
            strokes++;
            if (strokes % 25 === 0) await new Promise(r => setImmediate(r));
        }
    };

    const proseOrig = lines[mid];
    for (let rep = 0; rep < (check ? 4 : 30); rep++) {
        setLine(mid, '');
        await typeSeq(mid, proseText);
    }
    const prose = { tokenize: tokenize.splice(0), match: match.splice(0), whole: whole.splice(0) };
    const proseStrokes = strokes;

    for (let rep = 0; rep < (check ? 3 : 20); rep++) {
        for (const seq of mathSeqs) {
            setLine(mid, '$');
            await typeSeq(mid, seq);
        }
    }
    setLine(mid, proseOrig);

    console.log(`\ndocument ${size} lines (cold tokenize ${coldMs.toFixed(0)} ms, once per file open)`);
    console.log(' prose typing (outside math):');
    row('re-tokenize edited line', stats(prose.tokenize));
    row('match automatic snippets', stats(prose.match));
    row('total per keystroke', stats(prose.whole));
    console.log(' math typing (inside $...$, all single-line example sequences x20):');
    row('re-tokenize edited line', stats(tokenize));
    row('match automatic snippets', stats(match));
    row('expand snippet (on match)', stats(expand));
    row('total per keystroke', stats(whole));
    console.log(`  keystrokes: ${strokes - proseStrokes} math, ${expansions} expansions, ${pending} reported pending (snippets skipped)`);
    if (check) {
        const w = stats(whole), p = stats(prose.whole), m = stats(match);
        budget(w.mean < 0.5, `math keystroke mean ${w.mean.toFixed(3)} ms >= 0.5 ms`);
        budget(w.p99 < 3, `math keystroke p99 ${w.p99.toFixed(3)} ms >= 3 ms`);
        budget(p.p99 < 3, `prose keystroke p99 ${p.p99.toFixed(3)} ms >= 3 ms`);
        budget(m.p99 < 1.5, `snippet matching p99 ${m.p99.toFixed(3)} ms >= 1.5 ms with ${automatic.length} snippets`);
        budget(coldMs < 800, `cold tokenize ${coldMs.toFixed(0)} ms >= 800 ms for ${size} lines`);
        budget(pending === 0, `${pending} keystrokes saw a pending scope cache`);
        budget(parseMs < 150, `snippet parse ${parseMs.toFixed(0)} ms >= 150 ms`);
    }
    ctrl.dispose();
}
if (check) {
    console.log(budgetFailures ? `\n${budgetFailures} performance budget failure(s)` : '\nperformance budgets met');
    process.exit(budgetFailures ? 1 : 0);
}
console.log('\nnot measured here: editor -> extension host IPC, the text edit round trip, VS Code rendering');
