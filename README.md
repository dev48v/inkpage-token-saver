# inkpage-token-saver

**Cut Claude Code's input-token bill by rendering the bulky, rarely-changing
parts of each request — the system prompt, tool schemas, and old tool output —
into compact PNG pages, and letting the model read them back through its vision
channel.**

An image's token cost is fixed by its **pixel size, not by how many characters
are printed inside it**. So if you pack text tightly onto a page and drop it in
as an image, the model still reads it — but you pay for the pixels, not the
characters. On dense content that is roughly **3 characters per image-token vs 1
character per text-token**. inkpage is a small local proxy that makes that swap
automatically, before the request ever leaves your machine.

![what the model actually reads: a full system prompt + tool docs + grep output packed onto one dense page](docs/assets/example-render.png)

*Above is a real page from this renderer: ~4k characters that would cost ~1k
text-tokens, drawn as one image that costs a few hundred vision-tokens. `¶`
marks where an original line break was.*

---

## Quick start (30 seconds)

```bash
npx inkpage-token-saver serve                        # proxy on 127.0.0.1:47821
ANTHROPIC_BASE_URL=http://127.0.0.1:47821 claude     # point Claude Code at it
```

Open the dashboard at <http://127.0.0.1:47821/> to watch tokens saved, every
request's outcome, and the live config. Responses stream back **exactly as the
API returns them** — inkpage only ever rewrites the *request*, never the model's
output.

## What gets imaged (and what never does)

inkpage is deliberately conservative about *what* it moves to the vision
channel, because imaged text is read by a language-vision prior, not an OCR
engine:

| Region | Imaged? | Why |
|---|---|---|
| System prompt | ✅ relocated into the first user message as an image | Large, static, identical every turn |
| Tool descriptions | ✅ (schemas kept as text) | Prose is bulky; the callable schema stays intact so tool calls never break |
| Old `tool_result` dumps | ✅ in place | File reads, `grep`, command output — huge and rarely re-read verbatim |
| **The last N turns** | ❌ never | Freshest, most precision-sensitive content |
| **Blocks full of hashes / UUIDs / paths** | ❌ auto-detected, kept as text | A single mis-read character there is silent and wrong |
| **Anything that wouldn't save tokens** | ❌ profitability-gated | inkpage refuses to image a block unless it is projected to cost meaningfully fewer tokens |

Two safety rails are worth calling out because they are the difference between a
demo and a tool you can leave running:

- **Auto keep-sharp.** Before imaging, inkpage measures how much of a block is
  precision-critical (long hex, UUIDs, base64, absolute paths). Above a small
  threshold the block stays as text. You do not tag anything by hand.
- **Profitability gate.** Short, newline-heavy content can cost *more* as an
  image than as text. inkpage estimates both and only images when text loses.
  It will never inflate a request.

## Honest about the trade-off

This works because a vision model reconstructs text with its language prior —
which is exactly why it is **lossy in a specific way**:

- **Prose survives; identifiers can corrupt.** The prior repairs ordinary
  language (you read "jumbled wrods" fine too) but has no signal on a random
  hash. That is precisely why keep-sharp exists.
- **Misses are plausible, not garbled.** A mis-read tends to be a believable
  wrong value, not obvious noise — so the defaults are cautious and only the
  strongest imaged-text reader is enabled out of the box.

That is why the default model allow-list is narrow (see below), and why the
durable metric this tool reports is the **measured token delta**, not a
marketing percentage.

## Measurement you can check

When `measure` is on (default), every transformed request is scored against a
free `count_tokens` call on the *original* body and logged to
`~/.inkpage/events.jsonl`:

```json
{"ts":"…","model":"claude-fable-5","baselineTokens":5300,"transformedTokens":3122,"savedTokens":2178,"pageCount":2,"imagedChars":21151}
```

`savedTokens = baselineTokens − transformedTokens`. If it is not positive on
your traffic, you will see it.

## Offline export (no proxy, no API)

Render any text, file, or directory to PNG pages on their own:

```bash
inkpage export src/                 # a whole directory
cat prompt.txt | inkpage export --stdin
```

Each run writes a fresh `inkpage-export-XXXX/` folder of pages.

## Configuration

All settings resolve as **defaults ← `INKPAGE_*` env ← explicit override**, so
nothing hides in mutable global state.

| Env var | Default | Meaning |
|---|---|---|
| `INKPAGE_ENABLED` | `true` | Master switch; `false` = transparent pass-through |
| `INKPAGE_MODELS` | `claude-fable-5` | CSV of allowed model bases, or `off` |
| `INKPAGE_IMAGE_SYSTEM` | `true` | Image the system prompt |
| `INKPAGE_IMAGE_TOOLS` | `true` | Image verbose tool descriptions |
| `INKPAGE_IMAGE_HISTORY` | `true` | Image old `tool_result` dumps |
| `INKPAGE_KEEP_RECENT_TURNS` | `2` | Turns always left as text |
| `INKPAGE_MIN_BLOCK_CHARS` | `1500` | Skip blocks smaller than this |
| `INKPAGE_MAX_PAGES` | `12` | Hard cap on PNG pages per request |
| `INKPAGE_MEASURE` | `true` | Log the `count_tokens` counterfactual |
| `INKPAGE_UPSTREAM` | `https://api.anthropic.com` | Where to forward |
| `INKPAGE_PORT` / `INKPAGE_HOST` | `47821` / `127.0.0.1` | Listen address |

> **Widening the model list is opt-in on purpose.** Only enable a family after
> you have looked at its imaged-text reads on your own workload.

## Use it as a library

```ts
import { rewriteBody, typeset, resolveConfig } from 'inkpage-token-saver';

// Render text to PNG pages yourself:
const { pages } = typeset(bigToolOutput, /* maxPages */ 8);

// Or transform a whole Messages body:
const config = resolveConfig({ models: ['claude-fable-5'] });
const { body, stats } = rewriteBody(originalMessagesBody, config);
```

## How it works, in one pass

```
Claude Code ──POST /v1/messages──▶ inkpage ──rewritten──▶ api.anthropic.com
                                      │
        eligibility → keep-sharp → profitability → typeset → swap text for image
```

1. **Eligibility** — right method, path, and an allowed model, or forward untouched.
2. **Keep-sharp** — precision-critical blocks stay as text.
3. **Profitability** — image only when it actually saves tokens.
4. **Typeset** — pack text edge-to-edge onto pages sized to sit just under the
   API's resample threshold.
5. **Swap** — old `tool_result`s become images in place; the system prompt and
   tool docs are relocated into the first user message (the API forbids images
   in the `system`/`tools` fields) and replaced with a short pointer.

## Install for development

```bash
git clone https://github.com/dev48v/inkpage-token-saver
cd inkpage-token-saver
npm install
npm run build
npm test
```

## Prior art

The idea of imaging LLM context to save tokens is not new — see
[`teamchong/pxpipe`](https://github.com/teamchong/pxpipe), which explores it in
depth. inkpage is an **independent, from-scratch implementation** with different
goals: a small, readable codebase; a typed config instead of hidden global
state; automatic keep-sharp so you don't hand-tag blocks; and a profitability
gate so a request is never made larger. Runtime typesetting via a real font
(instead of a prebuilt bitmap atlas) keeps the renderer to a few hundred lines.

## License

MIT © dev48v
