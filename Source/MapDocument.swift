import AppKit

// One map = one .md source file. The text lives here; the web view edits it and reports every change.
@objc(MapDocument)
final class MapDocument: NSDocument {
    static let blank = "# 新主题 {type=root; id=root; desc=一句话概括这个主题}\n\n这里写这个主题讲什么、范围、这张图怎么读。\n\n想让 AI 来写：点菜单“文件 → 拷贝 AI 提示词”，粘给 AI；AI 写好后拷贝它的回答，再点“文件 → 从剪贴板新建”。\n"

    var text = MapDocument.blank
    private var savedText = MapDocument.blank

    override class var autosavesInPlace: Bool { false }

    override func makeWindowControllers() {
        addWindowController(MapWindowController())
    }

    private var mapWindow: MapWindowController? { windowControllers.first as? MapWindowController }

    override func read(from data: Data, ofType typeName: String) throws {
        guard let s = String(data: data, encoding: .utf8) else {
            throw NSError(domain: NSCocoaErrorDomain, code: NSFileReadInapplicableStringEncodingError,
                          userInfo: [NSLocalizedDescriptionKey: "这个文件不是 UTF-8 文本，打不开。"])
        }
        text = s.replacingOccurrences(of: "\r\n", with: "\n")
        savedText = text
        mapWindow?.loadDocumentText(keepView: true)
    }

    override func data(ofType typeName: String) throws -> Data { Data(text.utf8) }

    // Called by the web view after every edit
    func webChanged(_ newText: String) {
        text = newText
        if newText == savedText { updateChangeCount(.changeCleared) }
        else if !isDocumentEdited { updateChangeCount(.changeDone) }
    }

    override func save(to url: URL, ofType typeName: String, for saveOperation: NSDocument.SaveOperationType,
                       completionHandler: @escaping (Error?) -> Void) {
        let written = text
        super.save(to: url, ofType: typeName, for: saveOperation) { [weak self] error in
            if error == nil, saveOperation != .saveToOperation { self?.savedText = written }
            completionHandler(error)
        }
    }

    // Take the latest text from the page before any save, in case an edit message is still on its way
    override func save(_ sender: Any?) { flushThen { super.save(sender) } }
    override func saveAs(_ sender: Any?) { flushThen { super.saveAs(sender) } }
    private func flushThen(_ then: @escaping () -> Void) {
        guard let w = mapWindow else { return then() }
        w.currentText { [weak self] t in
            if let t { self?.webChanged(t) }
            then()
        }
    }

    // Another program (for example Claude) changed the file: reload it when there are no unsaved edits here
    override func presentedItemDidChange() {
        super.presentedItemDidChange()
        DispatchQueue.main.async { [weak self] in
            guard let self, let url = self.fileURL, !self.isDocumentEdited,
                  let mod = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate,
                  let known = self.fileModificationDate, mod > known,
                  let type = self.fileType else { return }
            try? self.revert(toContentsOf: url, ofType: type)
        }
    }
}
