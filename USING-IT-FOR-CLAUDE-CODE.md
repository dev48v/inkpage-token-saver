# Using inkpage to cut your own Claude Code tokens

Measured on real memory-folder + big-file traffic (Anthropic billing model:
text ≈ chars/4, image = pixels/750):

| Scenario | Result |
|---|---|
| Cold turn, big fresh context | **~60% input-token cut** |
| Warm cache, imaging cached memory/system | **net loss** — don't |
| Warm cache, imaging fresh tool output only | **~60% cut on that slice** |

## The rule

- ✅ Image **fresh, bulky tool output** — file reads, `grep`/`ls` dumps, big
  prompt/log reads, old tool_results. This is where the win is, cold or warm.
- ❌ Do **not** image the system prompt or the memory injection. It is small,
  static, and already a 0.1× cache read — imaging it costs more.
- ⚠️ On Opus/Sonnet the imaged text carries a read-accuracy risk; keep-sharp
  (auto) and keeping recent turns as text reduce but don't remove it.

## Safe profile — history-only, never a warm-cache loss

```bash
# from the repo root, after `npm run build`
INKPAGE_IMAGE_SYSTEM=false \
INKPAGE_IMAGE_TOOLS=false \
INKPAGE_IMAGE_HISTORY=true \
INKPAGE_MODELS="claude-opus-4-8,claude-sonnet-5,claude-fable-5,claude-haiku-4-5" \
INKPAGE_KEEP_RECENT_TURNS=2 \
INKPAGE_MEASURE=true \
node dist/cli.js serve
```

Then, in a **separate** terminal, launch Claude Code through it:

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:47821 claude
```

Watch <http://127.0.0.1:47821/> for tokens saved. To back out, just start
`claude` again without `ANTHROPIC_BASE_URL`.

## Prove-first (recommended) — shadow mode

Add `INKPAGE_SHADOW=true` to the proxy env above. It forwards every request
**untouched** but logs what it *would* have saved to `~/.inkpage/events.jsonl`.
Run normal work, then:

```bash
node scripts/analyze-events.mjs
```

Only flip shadow off once the numbers on your own traffic convince you.
