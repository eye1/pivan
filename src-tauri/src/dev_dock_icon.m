// macOS dev dock badge — shows "DEV" on the dock tile in debug builds.
#import <Cocoa/Cocoa.h>

void set_dev_dock_icon_from_base64(const char *base64_str) {
    (void)base64_str; // unused — kept for backward compat with calling code
    [[NSApp dockTile] setBadgeLabel:@"DEV"];
}
