#!/bin/bash
# Ralph Wiggum - Long-running AI agent loop
# Usage: ./ralph.sh [--tool codex|claude] [max_iterations]

set -eo pipefail

# Parse arguments
TOOL="codex"
MAX_ITERATIONS=1

while [[ $# -gt 0 ]]; do
  case $1 in
    --tool)
      TOOL="$2"
      shift 2
      ;;
    --tool=*)
      TOOL="${1#*=}"
      shift
      ;;
    *)
      # Assume it's max_iterations if it's a number
      if [[ "$1" =~ ^[0-9]+$ ]]; then
        MAX_ITERATIONS="$1"
      fi
      shift
      ;;
  esac
done

# Validate tool choice
if [[ "$TOOL" != "codex" && "$TOOL" != "claude" ]]; then
  echo "Error: Invalid tool '$TOOL'. Use codex or claude."
  exit 1
fi
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PRD_FILE="$SCRIPT_DIR/prd.json"
PROGRESS_FILE="$SCRIPT_DIR/progress.txt"
ARCHIVE_DIR="$SCRIPT_DIR/archive"
LAST_BRANCH_FILE="$SCRIPT_DIR/.last-branch"

# One writer per worktree. A stopped process leaves a visible lock after a hard kill.
mkdir -p .local
if ! mkdir .local/ralph.lock 2>/dev/null; then
  echo "Ralph already active or stale .local/ralph.lock" >&2
  exit 1
fi
trap 'rmdir .local/ralph.lock' EXIT
# Git tracks the PRD and progress together. Never reset a new branch's tracked progress.
CURRENT_BRANCH=$(jq -ebr '.branchName' "$PRD_FILE")
LAST_BRANCH=$(cat "$LAST_BRANCH_FILE" 2>/dev/null || true)
if [[ "$LAST_BRANCH" != "$CURRENT_BRANCH" && "$LAST_BRANCH" == ralph/* ]] &&
   git check-ref-format "refs/heads/$LAST_BRANCH" &&
   git show-ref --verify --quiet "refs/heads/$LAST_BRANCH"; then
  REV=$(git rev-parse "refs/heads/$LAST_BRANCH")
  ARCHIVE_FOLDER="$ARCHIVE_DIR/$(date +%Y-%m-%d)-${LAST_BRANCH#ralph/}-$REV"
  mkdir -p "$ARCHIVE_FOLDER"
  for item in prd.json progress.txt; do
    git show "$REV:scripts/ralph/$item" > "$ARCHIVE_FOLDER/$item"
  done
fi
printf '%s\n' "$CURRENT_BRANCH" > "$LAST_BRANCH_FILE"

echo "Starting Ralph - Tool: $TOOL - Max iterations: $MAX_ITERATIONS"

for i in $(seq 1 $MAX_ITERATIONS); do
  echo ""
  echo "==============================================================="
  echo "  Ralph Iteration $i of $MAX_ITERATIONS ($TOOL)"
  echo "==============================================================="

  BASE=$(git rev-parse HEAD)
  guard() {
    git show "$BASE:scripts/ralph/guard.mjs" | node --input-type=module - "$1" "$BASE"
  }
  guard before
  if [[ "$TOOL" == "codex" ]]; then
    codex.exe exec --sandbox workspace-write --color never - < "$SCRIPT_DIR/CLAUDE.md"
  else
    MSYS2_ARG_CONV_EXCL='*' claude --print --permission-mode dontAsk \
    --max-budget-usd 1 --strict-mcp-config \
    --tools 'Read,Glob,Grep,Edit,Write,Skill,Bash' \
    --allowedTools 'Read(./**)' 'Glob' 'Grep' 'Skill(superpowers:test-driven-development)' 'Skill(superpowers:verification-before-completion)' \
    'Edit(./src/**)' 'Edit(./tests/**)' \
    'Edit(./scripts/ralph/prd.json)' 'Edit(./scripts/ralph/progress.txt)' \
    'Bash(npm test)' 'Bash(npm run check)' < "$SCRIPT_DIR/CLAUDE.md"
  fi
  guard validate
  # Run the same checks without nested npm.cmd resolution under Git Bash.
  node --test tests/*.test.js
  node scripts/build.mjs
  guard after
  if jq -e 'all(.userStories[]; .passes == true)' "$PRD_FILE" >/dev/null; then
    echo "Ralph completed all tasks!"
    echo "Completed at iteration $i of $MAX_ITERATIONS"
    exit 0
  fi

  echo "Iteration $i complete. Continuing..."
  sleep 2
done

echo ""
echo "Ralph reached max iterations ($MAX_ITERATIONS) without completing all tasks."
echo "Check $PROGRESS_FILE for status."
exit 0
