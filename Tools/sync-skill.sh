#!/bin/zsh
# Copy the knowledge-mindmap skill text into prompt/knowledge-mindmap/, which build.sh puts into the app
# for 文件 → 拷贝 AI 提示词. Run it after changing the skill, then run ./build.sh.
set -eu
cd "$(dirname "$0")/.."
SKILL="${1:-$HOME/.claude/skills/knowledge-mindmap}"
DEST=prompt/knowledge-mindmap
rm -rf "$DEST"
mkdir -p "$DEST/references"
cp "$SKILL/SKILL.md" "$DEST/"
cp "$SKILL"/references/*.md "$DEST/references/"
echo "Copied $(ls "$DEST" "$DEST/references" | grep -c '\.md$') files from $SKILL"
