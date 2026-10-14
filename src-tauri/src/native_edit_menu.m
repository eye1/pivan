#import <AppKit/AppKit.h>
#include <stdbool.h>

static NSArray<NSMenuItem *> *history_items(void) {
    if (![NSThread isMainThread]) return nil;
    NSMenu *edit = [[NSApp.mainMenu itemWithTitle:@"Edit"] submenu];
    if (!edit) return nil;
    NSMenuItem *undo = nil, *redo = nil;
    for (NSMenuItem *item in edit.itemArray) {
        if (item.action == @selector(undo:)) {
            if (undo) return nil;
            undo = item;
        } else if (item.action == @selector(redo:)) {
            if (redo) return nil;
            redo = item;
        }
    }
    return undo && redo ? @[undo, redo] : nil;
}

// Retain original responder actions/masks. Never intercept model-owned keys.
bool pivan_hide_native_history_entries(void) {
    NSArray<NSMenuItem *> *items = history_items();
    if (!items) return false;
    for (NSMenuItem *item in items) {
        item.hidden = YES;
        item.allowsKeyEquivalentWhenHidden = YES;
        item.enabled = NO;
    }
    return true;
}

bool pivan_set_native_history_shortcuts_enabled(bool enabled) {
    NSArray<NSMenuItem *> *items = history_items();
    if (!items) return false;
    for (NSMenuItem *item in items) {
        if (!item.hidden || !item.allowsKeyEquivalentWhenHidden) return false;
    }
    for (NSMenuItem *item in items) item.enabled = enabled;
    return true;
}
