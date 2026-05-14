// macOS dock icon helpers.
#import <Cocoa/Cocoa.h>

/// Shows "DEV" badge on the dock tile (debug builds).
void set_dev_dock_badge(void) {
    [[NSApp dockTile] setBadgeLabel:@"DEV"];
}

/// Sets the app dock icon from raw PNG bytes.
/// Called in all builds so the raw release binary (outside .app) still shows the app icon.
void set_app_dock_icon_from_png(const unsigned char *data, size_t len) {
    NSData *imageData = [NSData dataWithBytesNoCopy:(void *)data length:len freeWhenDone:NO];
    NSImage *icon = [[NSImage alloc] initWithData:imageData];
    if (icon) {
        [NSApp setApplicationIconImage:icon];
    }
}
