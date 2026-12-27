#!/bin/sh
# Vercel skips the build on exit 0. Build if the comparison is unavailable
# or this is a redeploy of the same commit.
base=$VERCEL_GIT_PREVIOUS_SHA
test -n "$base" && test "$base" != "$(git rev-parse HEAD)" || exit 1

git diff --quiet "$base" HEAD -- . \
  ':!research' ':!scratch' ':!backtest_reports' ':!scripts' ':!scraper' \
  ':!whatsapp-bot' ':!.github' ':!supabase' ':!docs' ':(exclude,glob)*.md' || exit 1
