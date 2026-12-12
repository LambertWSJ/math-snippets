/*
 * Print typing drills from the "#@ ex" examples.
 * Usage: node scripts/drill.mjs [domain|all] [count]
 * Each drill shows the target LaTeX source, the exact keystrokes that
 * produce it with the snippets, and the snippet that does the work.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadExamples } from './examples.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const domain = process.argv[2] ?? 'all';
const count = Number(process.argv[3] ?? 10);

const pool = loadExamples(path.join(root, 'src')).filter(e => domain === 'all' || e.domain === domain);
for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
}

pool.slice(0, count).forEach((e, i) => {
    console.log(`#${i + 1}  ${e.desc}`);
    console.log(`  target : ${e.out.replaceAll('<N>', ' ').replaceAll('<TAB>', '')}`);
    console.log(`  keys   : ${e.typed}`);
    console.log('');
});
