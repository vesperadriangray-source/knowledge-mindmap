#!/bin/zsh
# Build 知识导图.app: bundle the web editor with esbuild, compile the Swift shell with swiftc (no Xcode needed), sign.
set -eu
cd "$(dirname "$0")"
# Installs straight into /Applications, so there is only one copy on this Mac.
# OUT=<path> builds somewhere else instead; SELFTEST=1 adds the scripted self-check in Source/SelfTest.swift
FINAL_APP="${OUT:-/Applications/知识导图.app}"
STAGING=$(mktemp -d "${TMPDIR:-/tmp}/knowledge-map-build.XXXXXX")
trap 'rm -rf "$STAGING"' EXIT
APP="$STAGING/知识导图.app"
RES="$APP/Contents/Resources/web"
mkdir -p "$APP/Contents/MacOS" "$RES"

# web editor
if [[ ! -d web/node_modules ]]; then (cd web && npm install); fi
web/node_modules/.bin/esbuild web/src/app.js --bundle --minify --format=iife --target=safari16 --legal-comments=none --log-level=warning --outfile="$RES/app.js"
cp web/app.html web/viewer-template.html "$RES/"
cp web/vendor/mermaid-11.12.0.min.js "$RES/mermaid.min.js"
cp Resources/AppIcon.icns "$APP/Contents/Resources/" # drawn by Tools/make-icon.swift
cp -R prompt "$APP/Contents/Resources/" # 文件 → 拷贝 AI 提示词 (skill copy refreshed by Tools/sync-skill.sh)

# Swift shell
swiftc -module-name KnowledgeMap -module-cache-path "${TMPDIR:-/tmp}/knowledge-map-module-cache" -swift-version 5 -O \
  -target arm64-apple-macosx14.0 ${SELFTEST:+-DSELFTEST} Source/*.swift -o "$APP/Contents/MacOS/KnowledgeMap" -framework AppKit -framework WebKit

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>KnowledgeMap</string>
<key>CFBundleIdentifier</key><string>local.knowledge-map.editor</string>
<key>CFBundleName</key><string>知识导图</string>
<key>CFBundleDisplayName</key><string>知识导图</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSHumanReadableCopyright</key><string>自用的知识导图编辑器。打开和保存的是 knowledge-mindmap 的源文本（.md）。</string>
<key>CFBundleDocumentTypes</key><array><dict>
  <key>CFBundleTypeName</key><string>知识导图源文本</string>
  <key>CFBundleTypeRole</key><string>Editor</string>
  <key>LSHandlerRank</key><string>Alternate</string>
  <key>LSItemContentTypes</key><array><string>net.daringfireball.markdown</string></array>
  <key>NSDocumentClass</key><string>MapDocument</string>
</dict></array>
<key>UTImportedTypeDeclarations</key><array><dict>
  <key>UTTypeIdentifier</key><string>net.daringfireball.markdown</string>
  <key>UTTypeDescription</key><string>Markdown</string>
  <key>UTTypeConformsTo</key><array><string>public.plain-text</string></array>
  <key>UTTypeTagSpecification</key><dict><key>public.filename-extension</key><array><string>md</string><string>markdown</string></array></dict>
</dict></array>
</dict></plist>
PLIST

# Sign with the same local certificate as 一瞥 when it is there, so the signature stays stable across builds
IDENTITY=$(security find-identity -p codesigning | awk '/"Glance Local Code Signing"/ {print $2; exit}')
codesign --force --sign "${IDENTITY:--}" --identifier local.knowledge-map.editor "$APP"
codesign --verify --strict "$APP"
# A running copy would lose its files when the old bundle is replaced; ask it to quit (it asks about unsaved changes)
if [[ -z "${OUT:-}" ]] && pgrep -qf "$FINAL_APP/Contents/MacOS/"; then
  osascript -e 'tell application id "local.knowledge-map.editor" to quit' || true
  sleep 1
  if pgrep -qf "$FINAL_APP/Contents/MacOS/"; then echo "知识导图 is still open; quit it and run again" >&2; exit 1; fi
fi
if [[ -d "$FINAL_APP" ]]; then mv "$FINAL_APP" "$STAGING/previous.app"; fi
mv "$APP" "$FINAL_APP"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$FINAL_APP"
echo "Built $FINAL_APP"
