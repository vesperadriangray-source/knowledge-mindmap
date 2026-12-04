// Draw the app icon (a small mind map: one root, three branches) and write Resources/AppIcon.icns.
// Run from the project folder: swift Tools/make-icon.swift
import AppKit

let S: CGFloat = 1024
func color(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(red: CGFloat(hex >> 16 & 0xff) / 255, green: CGFloat(hex >> 8 & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: a)
}

func draw(_ ctx: CGContext) {
    // macOS icon grid: 824 pt rounded square centred in 1024, a little lower for the shadow
    let tile = CGRect(x: 100, y: 112, width: 824, height: 824)
    let tilePath = CGPath(roundedRect: tile, cornerWidth: 186, cornerHeight: 186, transform: nil)
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -12), blur: 28, color: color(0x000000, 0.28))
    ctx.addPath(tilePath); ctx.setFillColor(color(0xF6F3EC)); ctx.fillPath()
    ctx.restoreGState()
    ctx.saveGState()
    ctx.addPath(tilePath); ctx.clip()
    let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [color(0xFBF9F4), color(0xEAE4D8)] as CFArray, locations: [0, 1])!
    ctx.drawLinearGradient(grad, start: CGPoint(x: 512, y: tile.maxY), end: CGPoint(x: 512, y: tile.minY), options: [])
    ctx.restoreGState()

    // root on the left, three children on the right (y grows upward)
    let root = CGRect(x: 168, y: 452, width: 250, height: 120)
    let kids: [(CGRect, UInt32, UInt32)] = [
        (CGRect(x: 560, y: 676, width: 300, height: 104), 0x5B8DEF, 0x3F6FCF), // step: blue
        (CGRect(x: 560, y: 460, width: 300, height: 104), 0xF0A43A, 0xD0861E), // candidate: amber
        (CGRect(x: 560, y: 244, width: 300, height: 104), 0x8E7CE0, 0x6F5CC4), // wrap: purple
    ]
    ctx.setLineCap(.round); ctx.setLineWidth(22); ctx.setStrokeColor(color(0x8A94A0))
    for (k, _, _) in kids {
        let a = CGPoint(x: root.maxX + 6, y: root.midY), b = CGPoint(x: k.minX - 6, y: k.midY), mx = (a.x + b.x) / 2
        ctx.move(to: a); ctx.addCurve(to: b, control1: CGPoint(x: mx, y: a.y), control2: CGPoint(x: mx, y: b.y)); ctx.strokePath()
    }
    func pill(_ r: CGRect, _ fill: CGColor, _ edge: CGColor) {
        let p = CGPath(roundedRect: r, cornerWidth: r.height / 2.6, cornerHeight: r.height / 2.6, transform: nil)
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -5), blur: 10, color: color(0x000000, 0.18))
        ctx.addPath(p); ctx.setFillColor(fill); ctx.fillPath()
        ctx.restoreGState()
        ctx.addPath(p); ctx.setStrokeColor(edge); ctx.setLineWidth(6); ctx.strokePath()
    }
    // a "text line" inside a box
    func bar(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ c: CGColor) {
        ctx.addPath(CGPath(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerWidth: h / 2, cornerHeight: h / 2, transform: nil))
        ctx.setFillColor(c); ctx.fillPath()
    }
    pill(root, color(0x3B4452), color(0x2C333E))
    bar(root.minX + 44, root.midY - 14, root.width - 88, 28, color(0xFFFFFF, 0.92))
    for (k, fill, edge) in kids {
        pill(k, color(fill), color(edge))
        bar(k.minX + 36, k.midY + 4, k.width * 0.58, 22, color(0xFFFFFF, 0.95))
        bar(k.minX + 36, k.midY - 30, k.width * 0.38, 16, color(0xFFFFFF, 0.7))
    }
}

let fm = FileManager.default
let iconset = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("AppIcon.iconset")
try? fm.removeItem(at: iconset)
try! fm.createDirectory(at: iconset, withIntermediateDirectories: true)
for (pt, scale) in [(16, 1), (16, 2), (32, 1), (32, 2), (128, 1), (128, 2), (256, 1), (256, 2), (512, 1), (512, 2)] {
    let px = pt * scale
    let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.interpolationQuality = .high
    ctx.scaleBy(x: CGFloat(px) / S, y: CGFloat(px) / S)
    draw(ctx)
    let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
    let name = scale == 1 ? "icon_\(pt)x\(pt).png" : "icon_\(pt)x\(pt)@2x.png"
    try! rep.representation(using: .png, properties: [:])!.write(to: iconset.appendingPathComponent(name))
}
let out = URL(fileURLWithPath: fm.currentDirectoryPath).appendingPathComponent("Resources/AppIcon.icns")
let p = Process()
p.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
p.arguments = ["-c", "icns", iconset.path, "-o", out.path]
try! p.run(); p.waitUntilExit()
print(p.terminationStatus == 0 ? "wrote \(out.path)" : "iconutil failed")
