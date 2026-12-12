/*
 * Read the "#@" annotations from src/*.hsnips.
 *   #@ domain <name>         sets the domain for the snippets that follow
 *   #@ ex  <typed> ==> <out>  example typed inside inline math, in markdown and LaTeX
 *   #@ exi <typed> ==> <out>  example typed inside inline math $...$ in markdown only
 *   #@ exd <typed> ==> <out>  example typed inside display math: a markdown $$ block
 *                             or LaTeX, where an environment expands over several lines
 * Each example is attached to the snippet header that follows it. In <out>,
 * <N> is a newline and <TAB> a tab.
 */
import fs from 'node:fs';
import path from 'node:path';

const KINDS = ['ex', 'exi', 'exd'];

export function loadExamples(srcDir) {
    const out = [];
    for (const file of fs.readdirSync(srcDir).filter(f => f.endsWith('.hsnips')).sort()) {
        const lines = fs.readFileSync(path.join(srcDir, file), 'utf8').split(/\r?\n/);
        let domain = '';
        let pending = [];
        lines.forEach((text, i) => {
            const kind = KINDS.find(k => text.startsWith(`#@ ${k} `));
            if (text.startsWith('#@ domain ')) {
                domain = text.slice('#@ domain '.length).trim();
            } else if (kind) {
                const body = text.slice(`#@ ${kind} `.length);
                const at = body.indexOf(' ==> ');
                if (at < 0) throw new Error(`${file}:${i + 1}: example needs " ==> "`);
                pending.push({
                    file, line: i + 1, domain, kind,
                    typed: body.slice(0, at),
                    out: body.slice(at + 5),
                });
            } else if (text.startsWith('snippet')) {
                const header = text.slice('snippet'.length).trim();
                const desc = /"([^"]+)"/.exec(header)?.[1] ?? '';
                for (const ex of pending) { ex.snippet = header; ex.desc = desc; out.push(ex); }
                pending = [];
            }
        });
    }
    return out;
}
