import AppKit
import CoreGraphics
import Foundation

let args = Array(CommandLine.arguments.dropFirst())
let outputJson = args.first == "--json"
let ownerNeedle = outputJson ? (args.dropFirst().first ?? "repohub-gui") : (args.first ?? "repohub-gui")
let needle = ownerNeedle.lowercased()
let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
let windows = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] ?? []

func numberValue(_ dict: [String: Any], _ key: String) -> Int? {
    if let value = dict[key] as? Int { return value }
    if let value = dict[key] as? Double { return Int(value.rounded()) }
    if let value = dict[key] as? CGFloat { return Int(value.rounded()) }
    if let value = dict[key] as? NSNumber { return value.intValue }
    return nil
}

for window in windows {
    let owner = window[kCGWindowOwnerName as String] as? String ?? ""
    let title = window[kCGWindowName as String] as? String ?? ""
    let ownerLower = owner.lowercased()
    let titleLower = title.lowercased()
    guard ownerLower.contains(needle) || titleLower.contains(needle) else { continue }
    guard let windowId = window[kCGWindowNumber as String] as? Int else { continue }
    if let pid = window[kCGWindowOwnerPID as String] as? pid_t,
       let app = NSRunningApplication(processIdentifier: pid) {
        app.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
    }

    if outputJson {
        let bounds = window[kCGWindowBounds as String] as? [String: Any] ?? [:]
        let payload: [String: Any] = [
            "windowId": windowId,
            "owner": owner,
            "title": title,
            "pid": window[kCGWindowOwnerPID as String] as? Int ?? 0,
            "bounds": [
                "x": numberValue(bounds, "X") ?? 0,
                "y": numberValue(bounds, "Y") ?? 0,
                "width": numberValue(bounds, "Width") ?? 0,
                "height": numberValue(bounds, "Height") ?? 0,
            ],
        ]
        let data = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
        print(String(data: data, encoding: .utf8) ?? "{}")
    } else {
        print(windowId)
    }
    exit(0)
}

fputs("No matching on-screen window found for \(ownerNeedle)\n", stderr)
exit(1)
