#!/usr/bin/env bash
# Prove-first: forwards every request untouched, logs what it WOULD save.
cd "$(dirname "$0")/.." || exit 1
INKPAGE_SHADOW=true \
INKPAGE_MODELS="${INKPAGE_MODELS:-claude-opus-4-8,claude-sonnet-5,claude-fable-5,claude-haiku-4-5}" \
INKPAGE_MEASURE=true \
node dist/cli.js serve
