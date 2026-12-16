# Web Inspector heap snapshots

How to inspect what retains the JavaScript heap of a running Pivan. The Settings switch contract is in [Preferences and diagnostics](preferences-diagnostics.md#web-inspector-opt-in-t2271).

## Enable and attach

1. In Safari, open Settings → Advanced and turn on **Show features for web developers** if the Develop menu is missing.
2. In Pivan, open Settings → **Diagnostics** and turn on **Web Inspector for heap snapshots**. It needs macOS 13.3 or newer. The switch shows the native state read back from the app.
3. In Safari, choose Develop → this Mac → Pivan → the main WebView. Do not attach to another Pivan instance or a Safari tab.
4. When finished, turn the switch off or quit Pivan. Inspection is never saved and is off at every launch.

Inspection lets a local debugger read session text, secrets and paths and run code in the window. Use it only on this Mac and do not leave it on unattended.

## Take and compare snapshots

1. In Safari's Inspector, open **Timelines** and use the pencil beside **Enabled Timelines** to turn on **JavaScript Allocations**; keep Screenshots and unrelated timelines off. Select the **JavaScript Allocations** row, then the **Snapshot List** view.
2. Click the camera button (**Take snapshot**) at a quiet baseline: snapshot A. A fresh dev instance gives about 14 MB; a long-running session can take much longer and pause the app while it runs.
3. Repeat the suspect workload a fixed number of times, wait, and take B, then C. Use the compare button beside the camera to see what grew between two snapshots.
4. Open a snapshot with the arrow on its row. Sort **Instances** by Self Size or Count and select a growing class, such as `Object`, `Function` or `string`. Its **retainers** show the chain from a root that keeps the object alive; a cache, store or closure holding many instances is the usual cause.

The **Memory** timeline alone only charts categories (JavaScript, images, layers, page); it takes no heap snapshot. Waiting is not a guaranteed garbage collection, so a settled count can still contain unreachable objects. Record any explicit collection separately.

## Reading the numbers

Inspector sizes cover the JavaScript heap, not the process footprint. The WebContent process also holds native graphics, caches and allocator capacity that never appear in a heap snapshot, so the two totals do not add up or need to match. Compare snapshots with each other, and use the footprint only to say whether the process as a whole moved.

## Privacy

Heap snapshots and timelines contain transcript text, paths and possibly credentials. Keep them in a private local folder, such as the task's scratch, and never attach or commit them. Share only reviewed counts and class names.
