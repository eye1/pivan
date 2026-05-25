import AppKit
import CoreGraphics
import Foundation

let ownerNeedle = CommandLine.arguments.dropFirst().first ?? "repohub-gui"
let needle = ownerNeedle.lowercased()
let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
let windows = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] ?? []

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
    print(windowId)
    exit(0)
}

fputs("No matching on-screen window found for \(ownerNeedle)\n", stderr)
exit(1)
