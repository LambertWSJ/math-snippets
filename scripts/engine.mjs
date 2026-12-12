/*
 * Headless emulation of HyperSnips for tests. It reuses the extension's own
 * parser, code-block runner and snippet layout, and re-implements only the
 * matching rules of completion.ts and the tab-stop navigation, so the
 * snippets are exercised exactly as the editor would run them.
 */
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { findHsnipsExtension } from './hsnips-ext.mjs';
import { MACROS } from './build.mjs';

const require = createRequire(import.meta.url);

const ext = findHsnipsExtension();

/* Minimal stand-in for the parts of the vscode API used by the code we load. */
class SnippetString {
    constructor(value = '') { this.value = value; }
    appendText(s) { this.value += s.replace(/[$}\\]/g, '\\$&'); return this; }
}
const vscodeMock = { SnippetString };
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
    if (request === 'vscode') return vscodeMock;
    return originalLoad.call(this, request, ...rest);
};

const { parse } = require(path.join(ext, 'out', 'parser.js'));
const { HSnippetUtils } = require(path.join(ext, 'out', 'hsnippetUtils.js'));
const { getSnippetLayout } = require(path.join(ext, 'out', 'snippetLayout.js'));

const guardSource = new RegExp(MACROS['@T@']).source;

/* The plain word a snippet is triggered by, or null for symbol and pattern triggers. */
export function wordOf(sn) {
    if (sn.trigger && /^[A-Za-z]+$/.test(sn.trigger)) return sn.trigger;
    if (!sn.regexp) return null;
    /* The extension wraps a regex trigger as (?:...)(?![\s\S]); undo that, then strip guards. */
    let src = sn.regexp.source.replace(/^\(\?:/, '').replace(/\)\(\?!\[\\s\\S\]\)$/, '');
    while (src.startsWith(guardSource)) src = src.slice(guardSource.length);
    for (let m; (m = /^\(\?<!\[[^\]]*\]\)/.exec(src));) src = src.slice(m[0].length);
    return /^[A-Za-z][A-Za-z0-9]*$/.test(src) ? src : null;
}

export function parseSnippets(content) {
    return parse(content);
}

/* Expand one snippet; returns the plain text and its tab-stop parts. */
function expandSnippet(snippet, groups) {
    const utils = new HSnippetUtils();
    const t = new Proxy([...snippet.initialTabstops], {
        get(target, key, receiver) {
            if (typeof key === 'string' && /^\d+$/.test(key)) return target[Number(key)] ?? '';
            return Reflect.get(target, key, receiver);
        },
    });
    const result = snippet.generator(t, groups, '', '', utils);
    result[1] = result[1].map(b => HSnippetUtils.format(b, utils, true));
    const { text, parts } = getSnippetLayout(result);
    return { text, parts: parts.filter(p => p.block === undefined) };
}

export class Sim {
    /*
     * The simulated document is prefix + typed text + suffix, with the cursor
     * after the typed text. By default it is "$...$" (what Ctrl+M produces);
     * inMath:false gives plain prose. Scopes come from VS Code's real
     * grammars through Sim.scopesAt, installed by the test runner.
     */
    constructor(snippets, { inMath = true, prefix, suffix, lang = 'markdown' } = {}) {
        this.snippets = [...snippets].sort((a, b) => b.priority - a.priority);
        this.prefix = prefix ?? (inMath ? '$' : '');
        this.suffix = suffix ?? (inMath ? '$' : '');
        this.lang = lang;
        this.text = '';
        this.cur = 0;
        this.sel = null;
        this.stack = [];
        this.lastExpanded = null;
    }

    scopes() {
        const full = this.prefix + this.text + this.suffix;
        return Sim.scopesAt(this.lang, full, this.prefix.length + this.cur);
    }

    /* Matching rules mirrored from completion.ts (exact modes only). */
    findMatch(mode) {
        /* The editor hands regex triggers the whole line before the cursor, prefix included. */
        const full = this.prefix + this.text;
        const curFull = this.prefix.length + this.cur;
        const lineStartFull = full.lastIndexOf('\n', curFull - 1) + 1;
        const line = full.slice(lineStartFull, curFull);
        const base = lineStartFull - this.prefix.length;  /* line index -> this.text index */
        let ctxStart = line.length;
        while (ctxStart > 0 && !/\s/.test(line[ctxStart - 1])) ctxStart--;
        const context = line.slice(ctxStart);
        let scopes = null;
        for (const sn of this.snippets) {
            if (sn.contextFilter) {
                scopes ??= this.scopes();
                if (!sn.contextFilter({ scopes })) continue;
            }
            let matched = false;
            let start = ctxStart;
            let groups = [];
            if (sn.trigger) {
                if (sn.inword) {
                    matched = context.endsWith(sn.trigger);
                    start = line.length - sn.trigger.length;
                } else if (sn.wordboundary) {
                    const word = /[A-Za-z0-9_]*$/.exec(line)[0];
                    matched = word === sn.trigger;
                    start = line.length - word.length;
                } else {
                    matched = context === sn.trigger;
                }
                if (matched && sn.beginningofline) {
                    matched = /^\s*$/.test(line.slice(0, start));
                }
            } else if (sn.regexp) {
                const m = sn.regexp.exec(line);
                if (m) {
                    matched = true;
                    start = m.index;
                    groups = Array.from(m);
                }
            }
            if (!matched) continue;
            if (base + start < 0) continue;
            if (mode === 'auto' ? sn.automatic : start < line.length) return { sn, start: base + start, groups };
        }
        return null;
    }

    /* Shift every tab-stop range of every live session after an edit. */
    replace(s, e, str) {
        this.text = this.text.slice(0, s) + str + this.text.slice(e);
        const delta = str.length - (e - s);
        for (const session of this.stack) {
            for (const stop of session.stops) {
                for (const r of stop.ranges) {
                    const active = r === session.active;
                    if (e <= r.start) {
                        if (active && s === e && s === r.start) r.end += delta;
                        else { r.start += delta; r.end += delta; }
                    } else if (s >= r.end) {
                        if (active && s === r.end) r.end += delta;
                    } else {
                        r.end += delta;
                    }
                }
            }
        }
    }

    typeChar(ch) {
        const s = this.sel ? this.sel.start : this.cur;
        const e = this.sel ? this.sel.end : this.cur;
        this.replace(s, e, ch);
        this.cur = s + ch.length;
        this.sel = null;
        const hit = this.findMatch('auto');
        if (hit) this.expand(hit);
    }

    expand({ sn, start, groups }) {
        const { text, parts } = expandSnippet(sn, groups);
        this.lastExpanded = sn;
        this.replace(start, this.cur, text);
        const byId = new Map();
        for (const p of parts) {
            const r = { start: start + p.start, end: start + p.end };
            if (!byId.has(p.tabstop)) byId.set(p.tabstop, []);
            byId.get(p.tabstop).push(r);
        }
        const end = start + text.length;
        const final = byId.get(0) ?? [{ start: end, end }];
        const ids = [...byId.keys()].filter(k => k > 0).sort((a, b) => a - b);
        const stops = ids.map(id => ({ id, ranges: byId.get(id) }));
        stops.push({ id: 0, ranges: final });
        const session = { stops, idx: 0, active: null };
        this.stack.push(session);
        this.gotoStop(session);
    }

    gotoStop(session) {
        const stop = session.stops[session.idx];
        session.active = stop.ranges[0];
        const r = session.active;
        if (r.start === r.end) { this.cur = r.start; this.sel = null; }
        else { this.cur = r.end; this.sel = { start: r.start, end: r.end }; }
        if (stop.id === 0) {
            this.stack = this.stack.filter(x => x !== session);
        }
    }

    tab() {
        const session = this.stack.at(-1);
        if (session) {
            session.idx++;
            this.gotoStop(session);
            return;
        }
        const hit = this.findMatch('tab');
        if (hit) this.expand(hit);
    }

    typeSeq(seq) {
        for (let i = 0; i < seq.length;) {
            if (seq.startsWith('<T>', i)) { this.tab(); i += 3; }
            else if (seq.startsWith('<S>', i)) { this.typeChar(' '); i += 3; }
            else { this.typeChar(seq[i]); i++; }
        }
        return this;
    }
}
