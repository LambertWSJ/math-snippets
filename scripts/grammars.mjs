/*
 * Load the TextMate grammars that VS Code ships for markdown and LaTeX and
 * report the scopes at a cursor, the same way HyperScopes does. This is what
 * lets the tests see exactly what the editor sees.
 *
 * Grammar files are cached in .cache/grammars. A missing file is copied from
 * $VSCODE_EXTENSIONS (the "resources/app/extensions" folder of a VS Code
 * install) or downloaded from the VS Code repository at a pinned commit.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, '.cache', 'grammars');
const COMMIT = '8a14f0cc1b08d531eb83255ea3764ae22aa932b5';

/* scopeName -> file (extension/syntaxes/file) and injection targets */
const GRAMMARS = [
    { scope: 'text.html.markdown', ext: 'markdown-basics', file: 'markdown' },
    { scope: 'text.tex.latex', ext: 'latex', file: 'LaTeX' },
    { scope: 'text.tex', ext: 'latex', file: 'TeX' },
    { scope: 'text.tex.markdown_latex_combined', ext: 'latex', file: 'markdown-latex-combined' },
    { scope: 'source.cpp.embedded.latex', ext: 'latex', file: 'cpp-grammar-bailout' },
    { scope: 'text.html.markdown.math', ext: 'markdown-math', file: 'md-math' },
    { scope: 'markdown.math.block', ext: 'markdown-math', file: 'md-math-block', injectTo: ['text.html.markdown'] },
    { scope: 'markdown.math.inline', ext: 'markdown-math', file: 'md-math-inline', injectTo: ['text.html.markdown'] },
    { scope: 'markdown.math.codeblock', ext: 'markdown-math', file: 'md-math-fence', injectTo: ['text.html.markdown'] },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function ensure(g) {
    const dest = path.join(cacheDir, `${g.file}.tmLanguage.json`);
    if (fs.existsSync(dest)) return dest;
    fs.mkdirSync(cacheDir, { recursive: true });
    const rel = `extensions/${g.ext}/syntaxes/${g.file}.tmLanguage.json`;
    if (process.env.VSCODE_EXTENSIONS) {
        const src = path.join(process.env.VSCODE_EXTENSIONS, g.ext, 'syntaxes', `${g.file}.tmLanguage.json`);
        fs.copyFileSync(src, dest);
        return dest;
    }
    const url = `https://raw.githubusercontent.com/microsoft/vscode/${COMMIT}/${rel}`;
    for (let attempt = 1; attempt <= 6; attempt++) {
        const res = await fetch(url);
        if (res.ok) { fs.writeFileSync(dest, await res.text()); return dest; }
        if (res.status !== 429) throw new Error(`${url}: HTTP ${res.status}`);
        await sleep(3000 * attempt);
    }
    throw new Error(`${url}: rate limited`);
}

export async function loadGrammars() {
    const tm = require('vscode-textmate');
    const onig = require('vscode-oniguruma');
    const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')).buffer;
    await onig.loadWASM(wasm);
    const paths = new Map();
    for (const g of GRAMMARS) paths.set(g.scope, await ensure(g));

    const registry = new tm.Registry({
        onigLib: Promise.resolve({
            createOnigScanner: s => new onig.OnigScanner(s),
            createOnigString: s => new onig.OnigString(s),
        }),
        getInjections: scope => GRAMMARS.filter(g => g.injectTo?.includes(scope)).map(g => g.scope),
        loadGrammar: async scope => {
            const p = paths.get(scope);
            return p ? tm.parseRawGrammar(fs.readFileSync(p, 'utf8'), p) : undefined;
        },
    });
    const byLang = {
        markdown: await registry.loadGrammar('text.html.markdown'),
        latex: await registry.loadGrammar('text.tex.latex'),
    };

    /*
     * Scopes at `offset`: the token that starts at or contains the character
     * to the right of the cursor, or the last token of the line, which is the
     * rule HyperScopes applies.
     */
    const scopesAt = function (lang, text, offset) {
        const grammar = byLang[lang];
        const lines = text.split('\n');
        let state = null;
        let base = 0;
        for (const line of lines) {
            const r = grammar.tokenizeLine(line, state);
            state = r.ruleStack;
            if (offset <= base + line.length) {
                const ch = offset - base;
                const tok = r.tokens.find(t => t.startIndex <= ch && ch < t.endIndex) ?? r.tokens.at(-1);
                return tok.scopes;
            }
            base += line.length + 1;
        }
        return [];
    };
    scopesAt.byLang = byLang;
    return scopesAt;
}
