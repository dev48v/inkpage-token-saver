#!/usr/bin/env bash
# History-only profile: images fresh bulky tool output, never the cached
# memory/system prompt. The config that only ever wins. See USING-IT-FOR-CLAUDE-CODE.md
cd "$(dirname "$0")/.." || exit 1
INKPAGE_IMAGE_SYSTEM=false \
INKPAGE_IMAGE_TOOLS=false \
INKPAGE_IMAGE_HISTORY=true \
INKPAGE_MODELS="${INKPAGE_MODELS:-claude-opus-4-8,claude-sonnet-5,claude-fable-5,claude-haiku-4-5}" \
INKPAGE_KEEP_RECENT_TURNS=2 \
INKPAGE_MEASURE=true \
node dist/cli.js serve
