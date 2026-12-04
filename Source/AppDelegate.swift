import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = MainMenu.build()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.activate(ignoringOtherApps: true)
        #if SELFTEST
        openSelfTestFile()
        #endif
    }

    // Launching with no file opens a new untitled map; clicking the Dock icon with no window does the same
    func applicationShouldOpenUntitledFile(_ sender: NSApplication) -> Bool { true }

    // 文件 → 拷贝 AI 提示词 (without a map; the window controller adds the current map for the other item)
    @objc func copyAIPrompt(_ sender: Any?) {
        copyToClipboard(AIPrompt.text(currentSource: nil),
                        note: "已拷贝 AI 提示词：粘给 AI，再说要做什么主题的导图。写好后拷贝它的回答，用“文件 → 从剪贴板新建”打开。")
    }

    // 文件 → 从剪贴板新建: open the map source in an AI reply as a new, unsaved map
    @objc func newFromClipboard(_ sender: Any?) {
        guard let reply = NSPasteboard.general.string(forType: .string), !reply.isEmpty else {
            return alert("剪贴板里没有文字。", "先拷贝 AI 写好的回答，再点这一项。")
        }
        guard let source = AIPrompt.extractSource(from: reply) else {
            return alert("剪贴板里没找到导图源文本。",
                         "需要有一行根节点标题，比如“# 主题 {type=root; id=root}”。可以先用“文件 → 拷贝 AI 提示词”把格式说明给 AI，让它重写。")
        }
        let dc = NSDocumentController.shared
        do {
            guard let doc = try dc.makeUntitledDocument(ofType: dc.defaultType ?? "net.daringfireball.markdown") as? MapDocument else { return }
            doc.text = source
            doc.updateChangeCount(.changeDone)
            dc.addDocument(doc)
            doc.makeWindowControllers()
            doc.showWindows()
        } catch {
            alert("新建失败。", error.localizedDescription)
        }
    }

    func copyToClipboard(_ text: String, note: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        if let w = NSApp.keyWindow?.windowController as? MapWindowController { w.showMessage(note) }
        else { alert("已拷贝 AI 提示词。", note) }
    }

    private func alert(_ title: String, _ text: String) {
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        a.runModal()
    }
}
