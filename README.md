# math-snippets

Type MathJax math quickly in `.md` and `.tex` files in VS Code, with [HyperSnips](https://marketplace.visualstudio.com/items?itemName=draivin.hsnips). The workflow follows Gilles Castel's UltiSnips setup, redesigned around a wider set of subjects. The target renderer is HackMD (MathJax 3.2.2).

Subjects: core notation, calculus, sets and logic, number theory, probability and statistics, security (AES, SHA, ECDSA, TRNG), engineering mathematics, queueing theory and linear algebra.

## Design rules

1. Every snippet expands only inside math: `$...$`, `$$...$$`, and in LaTeX also `\(..\)`, `\[..\]` and the `equation` and `align` family. Nothing expands in prose, code blocks or inline code.
2. No regex trigger fires inside the argument of `\text{}`, `\mathrm{}`, `\operatorname{}` and similar, or inside a hex literal such as `0x1F`. The `@T@` macro expands to the lookbehind that enforces this when the snippets are built.
3. Enter math with `Ctrl+M` from Markdown All in One. There are no text triggers for opening math.
4. Letter triggers refuse to fire after a letter or a backslash (`@W@`, `@WD@`), so typing `\sin` by hand never triggers anything. Environment names (`pmat`, `ali`, ...) also refuse to fire right after `{` (`@WB@`), so typing `\begin{pmatrix}` by hand is safe.
5. A trigger never ends in an opening bracket or a quote and never contains `<`: the editor auto-closes brackets, and Markdown auto-closes `<` to `<>`, which would block the expansion or leave a stray `>`.
6. Command snippets add no trailing space, like typing the LaTeX command itself: follow `sin` with a space, `(`, `^` or `_`.
7. Fractions: `3/` and `(a+b)/` become fractions at once, but nothing is converted inside `^{}` or `_{}` (`a^{(p-1)/2}` stays as typed).
8. Environments (`pmat`, `bmat`, `vmat`, `pw`, `pm3x3`, `cv3`, ...) choose their layout from the cursor position: in a Markdown `$$` block and in LaTeX files they expand one row per line, indented; in inline Markdown `$...$` they stay on one line, because a newline would end an inline formula. Examples marked `#@ exi` (inline) and `#@ exd` (display) verify both.

Math zones are detected from the TextMate scopes that VS Code's own Markdown and LaTeX grammars produce (served by HyperScopes). The snippets do not parse the document themselves.

## Getting started

Using the snippets needs only Node, with no dependencies to install:

```bash
git clone https://github.com/LambertWSJ/math-snippets.git
cd math-snippets
node scripts/build.mjs          # src/*.hsnips -> hsnips/latex.hsnips and hsnips/markdown.hsnips
```

Install the HyperSnips extension (`draivin.hsnips`, which pulls in `draivin.hscopes`) and Markdown All in One (`yzhang.markdown-all-in-one`), then point HyperSnips at the built folder in your VS Code user settings:

```jsonc
"hsnips.hsnipsPath": "~/repos/math-snippets/hsnips"
```

Run `HyperSnips: Reload Snippets` after every rebuild. `hsnips/` is generated and not committed; the output is byte-identical on Linux and Windows.

### Remote development (SSH, WSL, containers)

A remote host has no Markdown or LaTeX grammar, so HyperScopes reports empty scopes there and no snippet can ever see that it is inside math. Run the snippet engine on the local (UI) side instead, and clone this repository locally:

```jsonc
"hsnips.hsnipsPath": "~/repos/math-snippets/hsnips",
"remote.extensionKind": {
    "draivin.hsnips": ["ui"],
    "draivin.hscopes": ["ui"],
    "vscode.markdown-math": ["ui"]
}
```

`vscode.markdown-math` must be listed too. It is a built-in extension that contains code, so in a remote window it runs on the remote side by default. If only HyperScopes runs locally it cannot see the math grammar, the scopes stay `meta.paragraph.markdown`, and no snippet expands. Then run `Developer: Reload Window`.

**Write these settings into the profile you actually use.** Every VS Code profile has its own `settings.json`; settings written to the default profile do not apply in a workspace that uses another profile. `Developer: Show Running Extensions` should show HyperSnips without an `SSH: ...` label.

### Troubleshooting

Type `hsping` or `hsdiag` in the file that misbehaves and press Tab. Both work anywhere, not only in math, and expand only when you press Tab.

| Symptom | Meaning |
| :-- | :-- |
| `hsping` does nothing | HyperSnips did not load the folder: check `hsnips.hsnipsPath` and run `HyperSnips: Reload Snippets` |
| `hsping` works, `hsdiag` does nothing | HyperSnips gets no scopes: HyperScopes is not in the same extension host |
| `hsdiag` prints `[]` | The side that runs HyperScopes has no Markdown grammar |
| `hsdiag` shows only `text.html.markdown` and `meta.paragraph.markdown` | The math grammar is missing: `vscode.markdown-math` is not set to `ui` |
| `hsdiag` shows `markup.math...` but nothing expands | The scopes are fine; check the character before the trigger (nothing expands after a letter, a backslash, or inside a `0x` literal) |

## latex-dojo: typing drills

```bash
node scripts/dojo.mjs init [--out DIR] [--length short|medium|long] [--align center|left|right]
```

creates `latex-dojo/` in the current directory (or in `DIR`). It is self-contained:

- `drill-*.md`: drills per subject plus a mixed set. Every problem has a target (a `$$` block), the keys to type, and an empty "Practice" `$$` block to type into. Turn on the Markdown preview and practice there.
- `cheatsheet.md`: a cheat sheet generated from the verified examples.
- `dojo.mjs`: a script that needs only Node and embeds the problem bank, so the folder can be moved anywhere.
  - `node dojo.mjs new [--length ...] [--align ...] [--seed N] [--force]` rewrites the drills. A file whose practice area holds text is kept unless you pass `--force`. Only `drill-mixed.md` is random; `--seed` makes it repeatable.
  - `node dojo.mjs clear` empties every practice area and touches nothing else. If you delete a closing `$$` by accident, the next heading restores it.
  - `node dojo.mjs update` pulls math-snippets (skipped when it has no remote), rebuilds the snippets, refreshes `dojo.mjs` and the cheat sheet, and regenerates the drills. Run `HyperSnips: Reload Snippets` afterwards.

`--length` sets how many items one problem holds: `short` up to 40 characters and 4 items, `medium` 70 and 6, `long` 150 and 12. `medium` and `long` leave out basic units (a bare command or a target of at most 10 characters). Environments and compound problems are always single problems.

## Development

The test suite needs MathJax and the TextMate libraries, so install the dev dependencies first (`mathjax-full`, `vscode-textmate`, `vscode-oniguruma`; the lock file is for pnpm). The tests also load the real HyperSnips parser from your VS Code extensions folder (set `HSNIPS_EXT` to point elsewhere) and download VS Code's Markdown and LaTeX grammars into `.cache/grammars` on first use (set `VSCODE_EXTENSIONS` to copy them from a local VS Code install instead).

```bash
node scripts/build.mjs
node scripts/test.mjs && node scripts/lint.mjs && node scripts/bench.mjs 5 --check
node scripts/bench.mjs          # full latency report
```

| Check | What it verifies |
| :-- | :-- |
| Examples | Every `#@ ex` expands to the expected text in Markdown and LaTeX; the same keys leave prose untouched; every result renders in MathJax 3.2.2 |
| Compound drills | Every line of `drills/compound.txt` produces its target in display math, and the target renders |
| Generated notes | Every formula in the cheat sheet and in all nine drill option combinations renders; medium and long hold no basic unit; clearing restores a file after typing |
| Math zones | Cursor positions are classified correctly using the real grammars |
| Trigger shadowing | Typing a letter trigger fires that snippet and not an earlier, shorter prefix |
| Hand-typed commands | 751 MathJax commands typed by hand trigger nothing |
| Hand-typed corpus | `corpus/` (valid LaTeX, hex constants, curve names) comes out unchanged |
| Lint | Every snippet has a description and an example; numbered tab stops need `$0`; no duplicate triggers; no trigger ends in a bracket or contains `<`; English only |
| Regex cost | Every regex takes under 10 ms on adversarial 1500-character lines |
| Latency budget | The real HyperSnips and HyperScopes code, on a 3000-line document with about 900 snippets, stays under 0.5 ms mean and 3 ms p99 per keystroke |

Reported for review but never failing: triggers one edit apart (a typo fires another snippet) and examples whose keys are not shorter than the result.

### Layout

- `src/*.hsnips`: the snippets, written by hand. `#@ ex <keys> ==> <result>` lines are executable examples; `<T>` is Tab, `<S>` a space, `<N>` a newline and `<TAB>` a tab character. `@T@`, `@W@`, `@WD@`, `@WB@` and `@NS@` in a trigger are macros expanded at build time.
- `drills/compound.txt`: compound drills, one per line as `title :: keys ==> target`.
- `corpus/`: hand-typed text that must never be changed by a snippet.
- `scripts/`: build, tests, lint, benchmark, and the generators for the cheat sheet and latex-dojo.

### Adding a snippet

1. Write the snippet in the matching `src/*.hsnips` file, with `#@ ex` examples above it.
2. Run `node scripts/build.mjs`, then the tests. The shadowing, hand-typing and hex checks tell you about conflicts.
3. Regenerate the notes with `node scripts/cheatsheet.mjs` or `node scripts/dojo.mjs init`.

## Known limitations

- Names such as `X25519` or `P256` (a capital letter followed by digits) get an automatic subscript at the start, becoming `X_{25}519`. Put them inside `\mathrm{}` or `\text{}`.
- `a/b` always becomes a fraction. For Kendall notation type `mm1` rather than `M/M/1`.

## License

MIT, see `LICENSE`.
