#if SELFTEST
import AppKit
import WebKit

// Only in builds made with `SELFTEST=1 ./build.sh`: after the map loads, make one edit through the page,
// save, check the file, undo, export, write a report and quit.
// Run: open -n <app> --args -ApplePersistenceIgnoreState YES -KMSelfTestFile <map.md> -KMSelfTestReport <report.txt>
// (the map is opened by the test itself, so restored windows of other files are never touched)
extension AppDelegate {
    func openSelfTestFile() {
        guard let file = UserDefaults.standard.string(forKey: "KMSelfTestFile") else { return }
        NSDocumentController.shared.openDocument(withContentsOf: URL(fileURLWithPath: file), display: true) { _, _, _ in }
    }
}

extension MapWindowController {
    // 拷贝 AI 提示词 and 从剪贴板新建; the user's clipboard text is put back afterwards
    func selfTestClipboard(document: MapDocument, log: @escaping (String) -> Void, finish: @escaping () -> Void) {
        let pb = NSPasteboard.general, saved = pb.string(forType: .string)
        let app = NSApp.delegate as! AppDelegate
        app.copyAIPrompt(nil)
        let prompt = pb.string(forType: .string) ?? ""
        log("prompt copied: \(prompt.contains("给 AI 的说明") && prompt.contains("附：SKILL.md")) (\(prompt.count) chars)")
        let before = NSDocumentController.shared.documents.count
        pb.clearContents()
        pb.setString("好的，导图如下：\n\n````markdown\n\(document.text)````\n\n有问题再说。", forType: .string)
        app.newFromClipboard(nil)
        let docs = NSDocumentController.shared.documents
        let made = docs.last as? MapDocument
        log("new from clipboard: \(docs.count == before + 1), same text: \(made?.text == document.text), untitled+edited: \(made?.fileURL == nil && made?.isDocumentEdited == true)")
        pb.clearContents()
        if let saved { pb.setString(saved, forType: .string) }
        finish()
    }

    func runSelfTest(web: WKWebView, document: MapDocument) {
        let d = UserDefaults.standard
        guard let report = d.string(forKey: "KMSelfTestReport"), let file = d.string(forKey: "KMSelfTestFile"),
              document.fileURL?.standardizedFileURL.path == URL(fileURLWithPath: file).standardizedFileURL.path else { return }
        var lines: [String] = []
        func log(_ s: String) { lines.append(s) }
        func finish() { try? lines.joined(separator: "\n").write(toFile: report, atomically: true, encoding: .utf8); exit(0) }
        let edit = """
        (() => { const box = document.querySelector('.box[data-id="d1"]'), r = box.getBoundingClientRect();
          const o = { bubbles: true, clientX: r.left + 5, clientY: r.top + 5, button: 0 };
          box.dispatchEvent(new PointerEvent('pointerdown', o)); window.dispatchEvent(new PointerEvent('pointerup', o));
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
          const inp = document.getElementById('rename'); inp.value = '自测节点';
          inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 'ok'; })()
        """
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            web.evaluateJavaScript(edit) { r, e in
                log("edit: \(r ?? "nil") \(e?.localizedDescription ?? "")")
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    log("edited flag after edit: \(document.isDocumentEdited)")
                    document.save(nil)
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                        let saved = (try? String(contentsOf: document.fileURL!, encoding: .utf8)) ?? ""
                        log("file has new node: \(saved.contains("自测节点"))")
                        log("edited flag after save: \(document.isDocumentEdited)")
                        web.evaluateJavaScript("KM.undo(); KM.text().includes('自测节点')") { r, _ in
                            log("text still has node after undo: \(r ?? "nil")")
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                                log("edited flag after undo: \(document.isDocumentEdited)")
                                web.evaluateJavaScript("KM.exportParts()") { r, _ in
                                    guard let json = r as? String,
                                          let parts = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: String],
                                          let html = try? Exporter.page(parts) else { log("export: failed"); return finish() }
                                    let out = report + ".export.html"
                                    try? html.write(toFile: out, atomically: true, encoding: .utf8)
                                    log("export: \(out) \(html.count) chars, cdn left: \(html.contains("cdn.jsdelivr")), placeholders left: \(html.contains("__DATA__") || html.contains("__CONFIG__"))")
                                    self.selfTestClipboard(document: document, log: log, finish: finish)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
#endif
