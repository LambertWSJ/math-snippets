/* Parse drills/compound.txt: "## domain" sections of "title :: keys ==> target" lines. */
import fs from 'node:fs';
import path from 'node:path';

export function loadCompound(root) {
    const out = [];
    let domain = '';
    const lines = fs.readFileSync(path.join(root, 'drills', 'compound.txt'), 'utf8').split('\n');
    lines.forEach((text, i) => {
        if (text.startsWith('## ')) { domain = text.slice(3).trim(); return; }
        if (!text.trim()) return;
        const a = text.indexOf(' :: ');
        const b = text.indexOf(' ==> ');
        if (a < 0 || b < 0) throw new Error(`drills/compound.txt:${i + 1}: expected "title :: keys ==> target"`);
        out.push({ line: i + 1, domain, title: text.slice(0, a), typed: text.slice(a + 4, b), out: text.slice(b + 5) });
    });
    return out;
}
