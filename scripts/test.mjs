/*
 * Test suite. Scopes come from VS Code's real markdown and LaTeX grammars,
 * the same input HyperSnips receives from HyperScopes.
 *   1. every "#@ ex" example expands to the expected text inside math, in
 *      both a markdown and a LaTeX document;
 *   2. the same keystrokes leave prose untouched (no expansion outside math);
 *   3. every expected result renders in MathJax 3.2.2 without an error node;
 *   4. math-zone detection matches the table of cursor positions below;
 *   5. typing any MathJax \command by hand fires no snippet;
 *   6. typing prose words inside \text{} fires no snippet in LaTeX files
 *      (markdown has no \text{} scope; those hits are only reported).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseSnippets, Sim, wordOf } from './engine.mjs';
import { loadExamples } from './examples.mjs';
import { loadCompound } from './drills.mjs';
import { buildCheatsheet } from './cheatsheet.mjs';
import { buildBank } from './dojo.mjs';
import { buildDrills, clearText, isDirty } from './dojo-runtime.mjs';
import { loadGrammars } from './grammars.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

Sim.scopesAt = await loadGrammars();
const snippets = parseSnippets(fs.readFileSync(path.join(root, 'hsnips', 'latex.hsnips'), 'utf8'));
const examples = loadExamples(path.join(root, 'src'));

/* ------------------------------------------------------------ MathJax */
const { mathjax } = require('mathjax-full/js/mathjax.js');
const { TeX } = require('mathjax-full/js/input/tex.js');
const { SVG } = require('mathjax-full/js/output/svg.js');
const { liteAdaptor } = require('mathjax-full/js/adaptors/liteAdaptor.js');
const { RegisterHTMLHandler } = require('mathjax-full/js/handlers/html.js');
require('mathjax-full/js/input/tex/base/BaseConfiguration.js');
require('mathjax-full/js/input/tex/ams/AmsConfiguration.js');
require('mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js');
require('mathjax-full/js/input/tex/configmacros/ConfigMacrosConfiguration.js');

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const mjDoc = mathjax.document('', {
    InputJax: new TeX({ packages: ['base', 'ams', 'newcommand', 'configmacros'] }),
    OutputJax: new SVG({ fontCache: 'none' }),
});

function renderError(tex) {
    const html = adaptor.outerHTML(mjDoc.convert(tex, { display: true }));
    const m = /data-mjx-error="([^"]*)"/.exec(html);
    if (m) return m[1];
    return html.includes('data-mml-node="merror"') ? 'merror' : null;
}

let failures = 0;
const fail = msg => { failures++; console.log('FAIL ' + msg); };
const expandToken = s => s.replaceAll('<N>', '\n').replaceAll('<TAB>', '\t');

/* ------------------------------------------------------------ examples */
/* Where each kind of example is typed: inline math, or display math (markdown $$ block, LaTeX). */
const CONTEXTS = {
    ex: [{ lang: 'markdown' }, { lang: 'latex' }],
    exi: [{ lang: 'markdown' }],
    exd: [{ lang: 'markdown', display: true }, { lang: 'latex' }],
};
const DISPLAY = { prefix: '$$\n', suffix: '\n$$' };
let exampleRuns = 0;
for (const ex of examples) for (const ctx of CONTEXTS[ex.kind]) {
    const { lang } = ctx;
    const tag = `${lang}${ctx.display ? ' display' : ''}`;
    const sim = new Sim(snippets, { inMath: true, lang, ...(ctx.display ? DISPLAY : {}) }).typeSeq(ex.typed);
    exampleRuns++;
    const got = sim.text.trim();
    const want = expandToken(ex.out).trim();
    if (got !== want) {
        fail(`${ex.file}:${ex.line} [${tag}] typed ${JSON.stringify(ex.typed)}\n     want ${JSON.stringify(want)}\n     got  ${JSON.stringify(got)}`);
    }
    if (lang === 'markdown') {
        const err = renderError(want);
        if (err) fail(`${ex.file}:${ex.line}  MathJax error on ${JSON.stringify(want)}: ${err}`);
    }
    if (!ex.typed.includes('<T>')) {
        const plain = new Sim(snippets, { inMath: false, lang }).typeSeq(ex.typed);
        const expected = ex.typed.replaceAll('<S>', ' ');
        if (plain.text !== expected) {
            fail(`${ex.file}:${ex.line} [${tag}]  expanded outside math: ${JSON.stringify(plain.text)}`);
        }
    }
}
console.log(`examples: ${examples.length} written, ${exampleRuns} runs (inline, display, LaTeX)`);

/* ------------------------------------------------------------ compound drills */
const compound = loadCompound(root);
for (const d of compound) {
    /* The practice area is a $$ block, so drills are checked in display math. */
    const got = new Sim(snippets, { inMath: true, ...DISPLAY }).typeSeq(d.typed).text.trim();
    if (got !== expandToken(d.out).trim()) fail(`drills/compound.txt:${d.line} "${d.title}"\n     want ${JSON.stringify(d.out)}\n     got  ${JSON.stringify(got)}`);
    const err = renderError(expandToken(d.out));
    if (err) fail(`drills/compound.txt:${d.line} "${d.title}": MathJax error ${err}`);
}
console.log(`compound drills: ${compound.length} checked`);

/* ------------------------------------------------------------ generated notes */
let notesMath = 0;
const checkMath = (name, tex) => {
    notesMath++;
    const err = renderError(tex);
    if (err) fail(`generated ${name}: MathJax error ${err} in ${JSON.stringify(tex.slice(0, 70))}`);
};
const cheat = buildCheatsheet();
for (const m of cheat.matchAll(/\$([^$\n]+)\$/g)) checkMath('cheatsheet', m[1]);
for (const m of cheat.matchAll(/```latex\n([\s\S]*?)\n```/g)) checkMath('cheatsheet', m[1]);
console.log(`cheat sheet: ${notesMath} formulas render in MathJax`);

/* ------------------------------------------------------------ latex-dojo drills */
const bank = buildBank();
const isUnit = t => /^\\[A-Za-z]+$/.test(t) || t.length <= 10;
let dojoFiles = 0, dojoTargets = 0;
for (const length of ['short', 'medium', 'long']) for (const align of ['center', 'left', 'right']) {
    const files = buildDrills(bank, { length, align, seed: 7 });
    for (const [name, text] of Object.entries(files)) {
        dojoFiles++;
        /* every target renders; the practice areas are empty or only a scaffold */
        for (const m of text.matchAll(/Target:\n\n\$\$\n([\s\S]*?)\n\$\$\n/g)) {
            dojoTargets++;
            const body = m[1];
            const err = renderError(body);
            if (err) fail(`dojo ${length}/${align} ${name}: MathJax error ${err} in ${JSON.stringify(body.slice(0, 70))}`);
            /* medium and long never contain a basic unit (a bare command or a tiny target) */
            if (length !== 'short') {
                const wrapped = /^\\begin\{(gathered|aligned)\}\n([\s\S]*)\n\\end\{\1\}$/.exec(body);
                /* grouped rows are never indented; an indented body is one multi-line environment */
                const isGroup = wrapped && !wrapped[2].split('\n').some(l => /^\s/.test(l));
                const items = isGroup ? wrapped[2].split('\n').map(l => l.replace(/^& /, '').replace(/ &$/, '').replace(/ \\\\$/, '')) : [body];
                for (const it of items) {
                    if (!it.includes('\n') && isUnit(it.trim()) && !it.includes('\\begin')) fail(`dojo ${length}/${align} ${name}: basic unit left in a problem: ${JSON.stringify(it)}`);
                }
            }
        }
        if (isDirty(text)) fail(`dojo ${length}/${align} ${name}: a fresh file reports practice text`);
        if (clearText(text) !== text) fail(`dojo ${length}/${align} ${name}: clearing a fresh file changes it`);
    }
}
console.log(`latex-dojo: ${dojoFiles} files, ${dojoTargets} targets checked (3 lengths x 3 alignments)`);

/* typing into practice areas, then clearing, must restore the file exactly */
{
    const fresh = buildDrills(bank, { length: 'medium', align: 'center', seed: 7 })['drill-calculus.md'];
    const typed = fresh.replace(/(Practice:\n\n\$\$\n)([\s\S]*?)(\n\$\$)/g, (_, a, body, c) =>
        a + body.replace(/\\begin\{gathered\}\n\n\\end\{gathered\}/, '\\begin{gathered}\n\\sin x \\\\\n\\cos^2\n\\end{gathered}').replace(/^$/, '\\sin x') + c);
    if (!isDirty(typed)) fail('latex-dojo: typed practice text is not detected');
    if (clearText(typed) !== fresh) fail('latex-dojo: clear does not restore the file after typing');
    /* a deleted closing $$ must not swallow the rest of the file */
    const broken = fresh.replace(/(Practice:\n\n\$\$\n[\s\S]*?\n)\$\$\n/, '$1');
    if (clearText(broken) !== fresh) fail('latex-dojo: clear does not heal a deleted closing $$');
}

/* ------------------------------------------------------------ math zone detection */
/* "|" marks the cursor. Each case types ";a" there and expects \alpha or not. */
const zones = [
    /* markdown */
    ['markdown', '$x|$', true],
    ['markdown', '$|$', true],
    ['markdown', '$$\n|\n$$', true],
    ['markdown', '$$\nx|\n$$', true],
    ['markdown', '$$x|$$', true],
    ['markdown', '$a + |b$', true],
    ['markdown', '- item $x|$', true],
    ['markdown', 'prose |only', false],
    ['markdown', '$x$ y|', false],
    ['markdown', '$x$| y', false],
    ['markdown', '$$\nx\n$$\ny|', false],
    ['markdown', '```c\n$x|\n```', false],
    ['markdown', '`code $x|`', false],
    ['markdown', '\\$x|', false],
    /* \text{} is protected by the @T@ lookbehind, not by grammar scopes */
    ['markdown', '$\\text{ if| and } x$', false],
    ['markdown', '$\\text{ if } x|$', true],
    ['markdown', '$\\text{a {b} c| d} x$', false],
    /* LaTeX */
    ['latex', 'text $x|$ more', true],
    ['latex', '$a + |b$', true],
    ['latex', '$$ x| $$', true],
    ['latex', '\\[ x| \\]', true],
    ['latex', '\\(x|\\)', true],
    ['latex', '\\begin{align}\n x|\n\\end{align}', true],
    ['latex', 'text $x$ mo|re', false],
    ['latex', '\\begin{document}\ntext |\n\\end{document}', false],
    ['latex', '% $x|$', false],
    ['latex', '$\\text{ if| and } x$', false],
    ['latex', '\\begin{align}\n \\text{ i|f } x\n\\end{align}', false],
    ['latex', '$\\text{ if } x|$', true],
];
for (const [lang, doc, want] of zones) {
    const at = doc.indexOf('|');
    const sim = new Sim(snippets, { prefix: doc.slice(0, at), suffix: doc.slice(at + 1), lang }).typeSeq(';a');
    const got = sim.text === '\\alpha';
    if (got !== want) fail(`zone ${lang} ${JSON.stringify(doc)}: want ${want}, got ${got}`);
}
console.log(`zones: ${zones.length} cases`);

/* ------------------------------------------------------------ diagnostics */
for (const [lang, doc] of [['markdown', '$|$'], ['markdown', 'prose |'], ['latex', '$|$']]) {
    const at = doc.indexOf('|');
    const mk = () => new Sim(snippets, { prefix: doc.slice(0, at), suffix: doc.slice(at + 1), lang });
    const ping = mk().typeSeq('hsping<T>').text;
    if (!ping.startsWith('hsnips ok')) fail(`hsping did not expand in ${lang} ${JSON.stringify(doc)}: ${JSON.stringify(ping)}`);
    const diag = mk().typeSeq('hsdiag<T>').text;
    if (!diag.startsWith('[') || !diag.includes('"')) fail(`hsdiag did not print scopes in ${lang} ${JSON.stringify(doc)}: ${JSON.stringify(diag)}`);
}
console.log('diagnostics: hsping and hsdiag expand by Tab in markdown and LaTeX');

/* ------------------------------------------------------------ trigger shadowing */
/* Typing a snippet's own trigger must fire that snippet, not an earlier-firing prefix. */
let shadowChecked = 0;
for (const sn of snippets) {
    if (!sn.automatic) continue;  /* Tab-triggered snippets never fire while typing */
    const word = wordOf(sn);
    if (!word) continue;
    shadowChecked++;
    const sim = new Sim(snippets, { inMath: true });
    for (const ch of word) {
        sim.typeChar(ch);
        if (sim.lastExpanded) break;
    }
    if (sim.lastExpanded !== sn) {
        const who = sim.lastExpanded ? (sim.lastExpanded.trigger || sim.lastExpanded.regexp.source.slice(0, 60)) : 'nothing';
        fail(`shadowed trigger "${word}": typing it fires ${who}`);
    }
}
console.log(`trigger shadowing: ${shadowChecked} word triggers checked`);

/* ------------------------------------------------------------ collision scan */
const mjRoot = path.dirname(require.resolve('mathjax-full/js/mathjax.js'));
const mapFiles = [
    'input/tex/base/BaseMappings.js',
    'input/tex/ams/AmsMappings.js',
    'input/tex/newcommand/NewcommandMappings.js',
];
const macroNames = new Set();
for (const f of mapFiles) {
    const src = fs.readFileSync(path.join(mjRoot, f), 'utf8');
    for (const m of src.matchAll(/^ {4}'?([A-Za-z]{2,})'?\s*:/gm)) macroNames.add(m[1]);
}
/* Exotic commands that legitimately contain an in-word trigger. */
const ALLOWED_COLLISIONS = new Set(['xxalignat', 'Finv']);
const collisions = new Map();
for (const name of macroNames) {
    if (ALLOWED_COLLISIONS.has(name)) continue;
    const sim = new Sim(snippets, { inMath: true });
    for (const ch of '\\' + name) {
        sim.typeChar(ch);
        if (sim.lastExpanded) break;
    }
    if (sim.lastExpanded) {
        const key = sim.lastExpanded.regexp ? String(sim.lastExpanded.regexp.source).slice(0, 48) : sim.lastExpanded.trigger;
        if (!collisions.has(key)) collisions.set(key, []);
        collisions.get(key).push('\\' + name);
    }
}
for (const [key, names] of collisions) {
    fail(`collision: snippet ${key} fires while typing ${names.slice(0, 8).join(' ')}${names.length > 8 ? ' ...' : ''}`);
}
console.log(`collision scan: ${macroNames.size} MathJax commands typed by hand`);

/* ------------------------------------------------------------ prose scan */
const proseWords = ('such that for all there exists integer integers interval since because therefore hence thus ' +
    'where when otherwise implies if and only if let suppose then prove proof positive negative prime divides ' +
    'modulo mod probability expected value variance distribution independent random variable sum summation ' +
    'limit limits function functions maximum minimum determinant dimension kernel image rank trace matrix ' +
    'vector scalar basis span linear cost context exponent express convergent converges bounded bound ' +
    'degree argument secant tangent cotangent logic logarithm partial derivative integral integration').split(' ');
for (const lang of ['latex', 'markdown']) {
    const hits = new Map();
    for (const word of proseWords) {
        const sim = new Sim(snippets, { prefix: '$\\text{ ', suffix: '}$', lang });
        for (const ch of word) {
            sim.typeChar(ch);
            if (sim.lastExpanded) break;
        }
        if (sim.lastExpanded) {
            const key = sim.lastExpanded.regexp ? sim.lastExpanded.regexp.source.slice(0, 40) : sim.lastExpanded.trigger;
            if (!hits.has(key)) hits.set(key, []);
            hits.get(key).push(word);
        }
    }
    for (const [key, words] of hits) {
        const line = `prose inside \\text{} [${lang}] fires ${key}  <-  ${words.join(', ')}`;
        fail(line);
    }
}

console.log(failures ? `\n${failures} failure(s)` : '\nall tests passed');
process.exit(failures ? 1 : 0);
