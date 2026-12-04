import AppKit
import UniformTypeIdentifiers
import WebKit

// One window per map: a web view running the editor page from the app bundle (Resources/web/app.html).
final class MapWindowController: NSWindowController, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let web: WKWebView
    private var pageReady = false
    private var pageURL: URL

    init() {
        let config = WKWebViewConfiguration()
        let handler = WeakMessageHandler()
        config.userContentController.add(handler, name: "km")
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 800), configuration: config)
        web.allowsBackForwardNavigationGestures = false
        let webDir = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        pageURL = webDir.appendingPathComponent("app.html")

        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 800),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.minSize = NSSize(width: 720, height: 420)
        window.contentView = web
        window.tabbingMode = .preferred
        super.init(window: window)
        handler.target = self
        window.delegate = self // lets the document ask about unsaved changes when the window closes
        shouldCascadeWindows = true
        window.setFrameAutosaveName("MapWindow")
        if window.frame.origin == .zero { window.center() }
        web.navigationDelegate = self
        web.uiDelegate = self
        web.loadFileURL(pageURL, allowingReadAccessTo: webDir)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    private var mapDocument: MapDocument? { document as? MapDocument }

    // MARK: talking to the page

    func loadDocumentText(keepView: Bool) {
        guard pageReady, let doc = mapDocument else { return }
        web.evaluateJavaScript("KM.load(\(jsString(doc.text)), \(keepView))", completionHandler: nil)
    }

    func currentText(_ done: @escaping (String?) -> Void) {
        guard pageReady else { return done(nil) }
        web.evaluateJavaScript("KM.text()") { result, _ in done(result as? String) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageReady = true
        loadDocumentText(keepView: false)
        #if SELFTEST
        if let doc = mapDocument { runSelfTest(web: web, document: doc) }
        #endif
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "changed":
            if let t = body["text"] as? String { mapDocument?.webChanged(t) }
        case "export":
            exportHTML(nil)
        default:
            break
        }
    }

    // Only the editor page itself may load in the web view; links in explanations open in the default browser
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if url.isFileURL && url.path == pageURL.path { return decisionHandler(.allow) }
        if action.navigationType == .linkActivated, let scheme = url.scheme, ["http", "https", "mailto"].contains(scheme) {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, let scheme = url.scheme, ["http", "https", "mailto"].contains(scheme) {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    // The page process can crash under memory pressure; reload it from the document text
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pageReady = false
        web.loadFileURL(pageURL, allowingReadAccessTo: pageURL.deletingLastPathComponent())
    }

    // MARK: menu actions

    @objc func exportHTML(_ sender: Any?) {
        guard pageReady, let window else { return }
        web.evaluateJavaScript("KM.exportParts()") { result, error in
            guard let json = result as? String, let parts = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: String] else {
                return self.showError("导出失败：\(error?.localizedDescription ?? "页面没有返回内容")")
            }
            if let err = parts["error"] { return self.showError("导出失败：\(err)") }
            let html: String
            do { html = try Exporter.page(parts) } catch { return self.showError("导出失败：\(error.localizedDescription)") }
            let panel = NSSavePanel()
            panel.allowedContentTypes = [.html]
            let base = self.mapDocument?.fileURL?.deletingPathExtension().lastPathComponent ?? parts["title"] ?? "知识导图"
            panel.nameFieldStringValue = base + ".html"
            if let dir = self.mapDocument?.fileURL?.deletingLastPathComponent() { panel.directoryURL = dir }
            panel.message = "导出一个只读的 HTML 页面，用浏览器打开就能看，不需要联网。"
            panel.beginSheetModal(for: window) { response in
                guard response == .OK, let url = panel.url else { return }
                do { try html.write(to: url, atomically: true, encoding: .utf8) }
                catch { self.showError("写入失败：\(error.localizedDescription)") }
            }
        }
    }

    @objc func copyAIPromptWithMap(_ sender: Any?) {
        currentText { text in
            guard let text, let app = NSApp.delegate as? AppDelegate else { return }
            app.copyToClipboard(AIPrompt.text(currentSource: text),
                                note: "已拷贝 AI 提示词和当前导图：粘给 AI，说要怎么改。改好后拷贝它的回答，用“文件 → 从剪贴板新建”打开。")
        }
    }

    func showMessage(_ text: String) { web.evaluateJavaScript("KM.msg(\(jsString(text)))", completionHandler: nil) }

    @objc func zoomInMap(_ sender: Any?) { web.evaluateJavaScript("KM.zoom(1)", completionHandler: nil) }
    @objc func zoomOutMap(_ sender: Any?) { web.evaluateJavaScript("KM.zoom(-1)", completionHandler: nil) }
    @objc func fitMap(_ sender: Any?) { web.evaluateJavaScript("KM.zoom(0)", completionHandler: nil) }
    @objc func expandMap(_ sender: NSMenuItem) { web.evaluateJavaScript("KM.expandTo(\(sender.tag))", completionHandler: nil) }

    private func showError(_ text: String) {
        let alert = NSAlert()
        alert.messageText = text
        if let window { alert.beginSheetModal(for: window) } else { alert.runModal() }
    }
}

// WKUserContentController keeps its handlers alive; this breaks the cycle back to the window controller
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(c, didReceive: m) }
}

// A Swift string as a JavaScript string literal
func jsString(_ s: String) -> String {
    let data = try! JSONSerialization.data(withJSONObject: s, options: [.fragmentsAllowed])
    return String(decoding: data, as: UTF8.self)
}
