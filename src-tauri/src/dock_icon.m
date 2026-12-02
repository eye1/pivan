#import <Cocoa/Cocoa.h>

void set_dev_dock_badge(void) {
    [[NSApp dockTile] setBadgeLabel:@"DEV"];
}

void set_app_dock_icon_from_png(const unsigned char *data, size_t len) {
    NSData *imageData = [NSData dataWithBytesNoCopy:(void *)data length:len freeWhenDone:NO];
    NSImage *icon = [[NSImage alloc] initWithData:imageData];
    if (icon) {
        [NSApp setApplicationIconImage:icon];
    }
}
