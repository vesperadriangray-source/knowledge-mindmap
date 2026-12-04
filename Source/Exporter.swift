import Foundation

// Build the read-only page: the same template the knowledge-mindmap skill uses (Resources/web/viewer-template.html),
// with the data filled in and mermaid written into the page so it works offline.
enum Exporter {
    enum Failure: LocalizedError {
        case missing(String)
        var errorDescription: String? { if case .missing(let f) = self { return "程序里缺少文件 \(f)，请重新构建。" }; return nil }
    }

    static func page(_ parts: [String: String]) throws -> String {
        let dir = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        guard let template = try? String(contentsOf: dir.appendingPathComponent("viewer-template.html"), encoding: .utf8) else {
            throw Failure.missing("viewer-template.html")
        }
        guard let mermaid = try? String(contentsOf: dir.appendingPathComponent("mermaid.min.js"), encoding: .utf8) else {
            throw Failure.missing("mermaid.min.js")
        }
        // "</script" and "<!--" only occur in strings and regular expressions there, where the escaped form means the same
        let inlineMermaid = "<script>" + mermaid.replacingOccurrences(of: "</script", with: "<\\/script", options: .caseInsensitive)
            .replacingOccurrences(of: "<!--", with: "<\\!--") + "</script>"

        let esc: (String) -> String = { s in
            s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
                .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
        }
        let values: [String: String] = [
            "__TITLE__": esc(parts["title"] ?? ""),
            "__SUBTITLE__": esc(parts["subtitle"] ?? ""),
            "__THEME_CLASS__": parts["themeClass"] ?? "theme-light",
            "__LEVEL_BUTTONS__": parts["levelButtons"] ?? "",
            "__DATA__": parts["data"] ?? "[]",
            "__CONFIG__": parts["config"] ?? "{}",
        ]
        // One pass over the template, so text inside the inserted data is never replaced again
        let pattern = "__(?:TITLE|SUBTITLE|THEME_CLASS|LEVEL_BUTTONS|DATA|CONFIG)__|<script src=\"https://cdn\\.jsdelivr\\.net/npm/mermaid@[^\"]*\"></script>"
        let re = try NSRegularExpression(pattern: pattern)
        let ns = template as NSString
        var out = "", last = 0
        for m in re.matches(in: template, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            let token = ns.substring(with: m.range)
            out += values[token] ?? inlineMermaid
            last = m.range.location + m.range.length
        }
        out += ns.substring(from: last)
        return out
    }
}
