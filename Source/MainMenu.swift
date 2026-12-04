import AppKit

// The menu bar, built in code (there is no nib). Standard actions go up the responder chain:
// file actions to NSDocument / NSDocumentController, editing actions to the web view,
// and the map actions (export, zoom, expand) to MapWindowController.
enum MainMenu {
    static func build() -> NSMenu {
        let bar = NSMenu()
        let appName = "知识导图"

        bar.addItem(submenu(appName, [
            item("关于\(appName)", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            item("隐藏\(appName)", #selector(NSApplication.hide(_:)), "h"),
            item("隐藏其他", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("全部显示", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            item("退出\(appName)", #selector(NSApplication.terminate(_:)), "q"),
        ]))

        let recent = NSMenu(title: "打开最近使用")
        // AppKit fills this menu by itself when it holds the clear item
        recent.addItem(item("清除菜单", #selector(NSDocumentController.clearRecentDocuments(_:))))
        let recentItem = NSMenuItem(title: "打开最近使用", action: nil, keyEquivalent: "")
        recentItem.submenu = recent

        bar.addItem(submenu("文件", [
            item("新建", #selector(NSDocumentController.newDocument(_:)), "n"),
            item("打开…", #selector(NSDocumentController.openDocument(_:)), "o"),
            recentItem,
            item("从剪贴板新建", #selector(AppDelegate.newFromClipboard(_:)), "n", [.command, .option]),
            .separator(),
            item("拷贝 AI 提示词", #selector(AppDelegate.copyAIPrompt(_:))),
            item("拷贝 AI 提示词（附当前导图）", #selector(MapWindowController.copyAIPromptWithMap(_:))),
            .separator(),
            item("关闭", #selector(NSWindow.performClose(_:)), "w"),
            item("保存", #selector(NSDocument.save(_:)), "s"),
            item("另存为…", #selector(NSDocument.saveAs(_:)), "s", [.command, .shift]),
            item("恢复到上次保存的版本", #selector(NSDocument.revertToSaved(_:))),
            .separator(),
            item("导出 HTML（只读页面）…", #selector(MapWindowController.exportHTML(_:)), "e", [.command, .shift]),
        ]))

        bar.addItem(submenu("编辑", [
            item("撤销", Selector(("undo:")), "z"),
            item("重做", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("剪切", #selector(NSText.cut(_:)), "x"),
            item("拷贝", #selector(NSText.copy(_:)), "c"),
            item("粘贴", #selector(NSText.paste(_:)), "v"),
            item("全选", #selector(NSText.selectAll(_:)), "a"),
        ]))

        bar.addItem(submenu("显示", [
            item("放大", #selector(MapWindowController.zoomInMap(_:)), "="),
            item("缩小", #selector(MapWindowController.zoomOutMap(_:)), "-"),
            item("适应窗口", #selector(MapWindowController.fitMap(_:)), "0"),
            .separator(),
            levelItem("展开到第一层", 1, "1"),
            levelItem("展开到第二层", 2, "2"),
            levelItem("展开到第三层", 3, "3"),
            levelItem("全部展开", 99, "9"),
            .separator(),
            item("进入全屏幕", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ]))

        let window = submenu("窗口", [
            item("最小化", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("缩放", #selector(NSWindow.performZoom(_:))),
            .separator(),
            item("前置全部窗口", #selector(NSApplication.arrangeInFront(_:))),
        ])
        bar.addItem(window)
        NSApp.windowsMenu = window.submenu
        return bar
    }

    private static func item(_ title: String, _ action: Selector?, _ key: String = "",
                             _ mods: NSEvent.ModifierFlags = [.command]) -> NSMenuItem {
        let it = NSMenuItem(title: title, action: action, keyEquivalent: key)
        if !key.isEmpty { it.keyEquivalentModifierMask = mods }
        return it
    }

    private static func levelItem(_ title: String, _ level: Int, _ key: String) -> NSMenuItem {
        let it = item(title, #selector(MapWindowController.expandMap(_:)), key, [.command, .option])
        it.tag = level
        return it
    }

    private static func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
        let menu = NSMenu(title: title)
        items.forEach(menu.addItem)
        let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        top.submenu = menu
        return top
    }
}
