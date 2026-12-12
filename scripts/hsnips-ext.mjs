/* Locate the installed draivin.hsnips extension (or $HSNIPS_EXT). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function findHsnipsExtension() {
    if (process.env.HSNIPS_EXT) return process.env.HSNIPS_EXT;
    const bases = ['.vscode-server/extensions', '.vscode/extensions'].map(d => path.join(os.homedir(), d));
    const found = [];
    for (const base of bases) {
        if (!fs.existsSync(base)) continue;
        for (const d of fs.readdirSync(base)) {
            if (d.startsWith('draivin.hsnips-')) found.push(path.join(base, d));
        }
    }
    if (found.length === 0) throw new Error('draivin.hsnips extension not found; set HSNIPS_EXT');
    return found.sort().at(-1);
}
