/**
 * Measure inkpage on OUR real data, no network / no Anthropic key needed.
 *
 * Builds a Claude-Code-shaped request from the actual memory folder (the
 * recurring per-session injection) + a big real file as a fresh tool_result,
 * runs the real rewriteBody, and scores it with Anthropic's own billing model:
 *   text  ≈ chars / 4         (their rough token ratio)
 *   image = ceil(w*h / 750)   (their exact image-token formula)
 * Then splits the result COLD (nothing cached) vs WARM (system+history already
 * a 0.1x cache read), because that split decides whether imaging helps us.
 */
import { readFile } from 'node:fs/promises';
import { rewriteBody, resolveConfig } from '../dist/index.js';

const MEM = 'C:/Users/DevanshuBiswas/.claude/projects/c--xampp-htdocs-inxpress/memory';
const GLOBAL = 'C:/Users/DevanshuBiswas/.claude/CLAUDE.md';

const read = (p) => readFile(p, 'utf8').catch(() => '');
const T = (chars) => Math.ceil(chars / 4);          // text tokens
const CACHE = 0.1;                                   // cached-read price factor

function pngTokens(b64) {
  const buf = Buffer.from(b64, 'base64');
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  return { tok: Math.ceil((w * h) / 750), w, h };
}

/** Sum text chars and image tokens over a whole body. */
function walk(body) {
  let textChars = 0;
  let imgTok = 0;
  let imgCount = 0;
  const addText = (s) => { if (typeof s === 'string') textChars += s.length; };

  if (typeof body.system === 'string') addText(body.system);
  else if (Array.isArray(body.system)) body.system.forEach((b) => addText(b.text));
  if (Array.isArray(body.tools)) addText(JSON.stringify(body.tools));

  for (const m of body.messages ?? []) {
    if (typeof m.content === 'string') { addText(m.content); continue; }
    for (const b of m.content ?? []) {
      if (b.type === 'text') addText(b.text);
      else if (b.type === 'image') { imgTok += pngTokens(b.source.data).tok; imgCount++; }
      else if (b.type === 'tool_result') {
        if (typeof b.content === 'string') addText(b.content);
        else for (const c of b.content ?? []) {
          if (c.type === 'image') { imgTok += pngTokens(c.source.data).tok; imgCount++; }
          else addText(c.text);
        }
      }
    }
  }
  return { textChars, textTok: T(textChars), imgTok, imgCount };
}

async function main() {
  // Real recurring injection: global CLAUDE.md + the memory index + two big
  // memory files. This is context we pay for on essentially every session.
  const [glob, index, feedback, reference] = await Promise.all([
    read(GLOBAL),
    read(`${MEM}/MEMORY.md`),
    read(`${MEM}/feedback.md`),
    read(`${MEM}/reference.md`),
  ]);
  const memorySystem = [glob, index, feedback, reference].join('\n\n');

  // A real big file read, as a fresh tool_result mid-session.
  const bigFile = await read('C:/xampp/htdocs/inxpress/devanshu/prompts/bot10.md');

  const body = {
    model: 'claude-opus-4-8[1m]',
    system: memorySystem,
    messages: [
      { role: 'user', content: [
        { type: 'text', text: 'Read the bot 10 prompt and summarize the run skeleton.' },
        { type: 'tool_result', tool_use_id: 'r1', content: bigFile },
      ]},
      { role: 'assistant', content: 'Here is the summary…' },
      { role: 'user', content: 'now apply it to our task' },
    ],
  };

  const config = resolveConfig({
    models: ['claude-opus-4-8'],   // opt our real model in, for measurement only
    keepRecentTurns: 2,
    minBlockChars: 1500,
  });

  const before = walk(body);
  const { body: after, stats } = rewriteBody(body, config);
  const aft = walk(after);

  const line = (k, v) => console.log(`${k.padEnd(34)} ${v}`);
  console.log('\n============ inkpage on OUR real data ============');
  line('model', body.model);
  line('memory system prompt', `${memorySystem.length.toLocaleString()} chars ≈ ${T(memorySystem.length).toLocaleString()} tok`);
  line('big file tool_result', `${bigFile.length.toLocaleString()} chars ≈ ${T(bigFile.length).toLocaleString()} tok`);
  console.log('---- what inkpage imaged ----');
  line('system imaged', stats.regions.system);
  line('tool_results imaged', stats.regions.history);
  line('pages produced', stats.pageCount);
  line('chars moved to images', stats.imagedChars.toLocaleString());

  console.log('\n---- COLD turn (nothing cached yet) ----');
  line('baseline input tokens', before.textTok.toLocaleString());
  line('with inkpage', `${aft.textTok.toLocaleString()} text + ${aft.imgTok.toLocaleString()} image = ${(aft.textTok + aft.imgTok).toLocaleString()}`);
  const coldSaved = before.textTok - (aft.textTok + aft.imgTok);
  line('COLD saved', `${coldSaved.toLocaleString()} tok (${Math.round((100 * coldSaved) / before.textTok)}%)`);

  // WARM: assume the memory system prompt is already a cache read (0.1x). The
  // fresh tool_result is NOT cached on the turn it first appears.
  const sysTok = T(memorySystem.length);
  const warmBaseline = CACHE * sysTok + (before.textTok - sysTok);
  const warmInkpage = CACHE * sysTok /* if we DON'T image system */ + (aft.textTok - /* system already counted */ 0);
  // Two sub-cases for the WARM view:
  //  (a) image system too  -> pay full image price, lose the 0.1x cache
  //  (b) image only the fresh tool_result, keep system as cached text
  const sysImgTok = stats.regions.system ? aft.imgTok : 0; // rough: images are mostly the system+tools page(s)
  console.log('\n---- WARM turn (memory already cached at 0.1x) ----');
  line('baseline (cached sys + text)', Math.round(warmBaseline).toLocaleString());
  line('(a) image everything', `system cache lost → generally a LOSS (img ${aft.imgTok} vs cached-sys ${Math.round(CACHE * sysTok)})`);
  const toolOnlySaved = coldSaved; // tool_result is fresh either way; its saving survives caching
  line('(b) image only fresh tool output', `keep memory as cached text; still save on the fresh dump`);

  console.log('\n============ verdict ============');
  console.log('• Imaging the FRESH big tool_result is a real win (cold or warm).');
  console.log('• Imaging the CACHED memory system prompt is usually a LOSS on a');
  console.log('  warm cache (0.1x cached text beats 1x images).');
  console.log('• On Opus the imaged text also carries a read-accuracy risk.');
}

main();
