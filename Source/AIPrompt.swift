import Foundation

// 文件 → 拷贝 AI 提示词: prompt/header.md plus the knowledge-mindmap skill copied into the app (Tools/sync-skill.sh),
// optionally followed by the current map. 文件 → 从剪贴板新建: take the map source back out of an AI reply.
enum AIPrompt {
    private static let skillFiles = [
        ("knowledge-mindmap/SKILL.md", "SKILL.md（技能正文）"),
        ("knowledge-mindmap/references/source-format.md", "references/source-format.md"),
        ("knowledge-mindmap/references/faithful-mode.md", "references/faithful-mode.md"),
        ("knowledge-mindmap/references/other-subjects.md", "references/other-subjects.md"),
    ]

    static func text(currentSource: String?,
                     dir: URL = Bundle.main.resourceURL!.appendingPathComponent("prompt", isDirectory: true)) -> String {
        let read = { (path: String) in (try? String(contentsOf: dir.appendingPathComponent(path), encoding: .utf8)) ?? "" }
        var parts = [read("header.md").trimmingCharacters(in: .whitespacesAndNewlines)]
        for (path, name) in skillFiles {
            let body = read(path).trimmingCharacters(in: .whitespacesAndNewlines)
            if !body.isEmpty { parts.append("---\n\n# 附：\(name)\n\n\(body)") }
        }
        if let src = currentSource {
            let fence = String(repeating: "`", count: max(4, longestFence(src) + 1))
            parts.append("---\n\n# 当前导图（在它的基础上改，输出改完后的整份源文本）\n\n\(fence)markdown\n\(src.trimmingCharacters(in: .newlines))\n\(fence)")
        }
        return parts.joined(separator: "\n\n") + "\n"
    }

    private static func longestFence(_ s: String) -> Int {
        s.components(separatedBy: "\n").map { $0.prefix { $0 == "`" }.count }.max() ?? 0
    }

    private static let rootHeading = try! NSRegularExpression(pattern: "^# .+\\{[^}]*\\btype=root\\b[^}]*\\}\\s*$", options: .anchorsMatchLines)

    private static func hasRoot(_ s: String) -> Bool {
        rootHeading.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }

    // A fence line: ``` or ~~~ (3 or more), optionally followed by an info word
    private static func fence(_ line: String) -> (Character, Int, String)? {
        guard let c = line.first, c == "`" || c == "~" else { return nil }
        let n = line.prefix { $0 == c }.count
        guard n >= 3 else { return nil }
        return (c, n, line.dropFirst(n).trimmingCharacters(in: .whitespaces))
    }

    // The map source inside an AI reply: the largest markdown code block that holds a root heading
    // (a reply may show a skeleton first, then the full map), or, when the AI forgot the code block,
    // everything from the front matter / root heading on.
    static func extractSource(from reply: String) -> String? {
        let lines = reply.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var best: String?
        var i = 0
        while i < lines.count {
            // skip every code block as a whole, so the closing fence of another block is never read as an opening
            if let (c, n, info) = fence(lines[i]) {
                var j = i + 1
                while j < lines.count {
                    if let (c2, n2, rest) = fence(lines[j]), c2 == c, n2 >= n, rest.isEmpty { break }
                    j += 1
                }
                if j < lines.count {
                    let inner = lines[(i + 1)..<j]
                    let block = inner.joined(separator: "\n")
                    // an odd number of inner fences means an outer ``` was closed by an inner one: fall through
                    if ["", "markdown", "md"].contains(info.lowercased()) && hasRoot(block)
                        && inner.filter({ fence($0) != nil }).count % 2 == 0 {
                        if block.count > (best?.count ?? -1) { best = block }
                    }
                    i = j + 1
                    continue
                }
            }
            i += 1
        }
        if let best { return best.trimmingCharacters(in: .newlines) + "\n" }
        guard let r = lines.firstIndex(where: { hasRoot($0) }) else { return nil }
        var start = r
        // include a front matter block right above the root heading
        if let close = lines[..<r].lastIndex(where: { $0 == "---" }),
           lines[(close + 1)..<r].allSatisfy({ $0.trimmingCharacters(in: .whitespaces).isEmpty }),
           let open = lines[..<close].lastIndex(where: { $0 == "---" }),
           lines[(open + 1)..<close].allSatisfy({ $0.range(of: "^[A-Za-z][\\w.]*:", options: .regularExpression) != nil }) {
            start = open
        }
        // stop at a bare fence that closes nothing: that is the end of an outer ``` block
        var end = lines.count, open = false
        for k in start..<lines.count {
            guard let f = fence(lines[k]) else { continue }
            if open { if f.2.isEmpty { open = false } }
            else if f.2.isEmpty { end = k; break }
            else { open = true }
        }
        return lines[start..<end].joined(separator: "\n").trimmingCharacters(in: .newlines) + "\n"
    }
}
