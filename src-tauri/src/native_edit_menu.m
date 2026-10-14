#import <AppKit/AppKit.h>
#include <stdbool.h>

// Keep the original responder actions and key equivalents. Only their rows hide.
bool pivan_hide_native_history_entries(void) {
    if (![NSThread isMainThread]) return false;
    NSMenu *edit = [[NSApp.mainMenu itemWithTitle:@"Edit"] submenu];
    if (!edit) return false;
    NSMenuItem *undo = nil, *redo = nil;
    for (NSMenuItem *item in edit.itemArray) {
        if (item.action == @selector(undo:)) {
            if (undo) return false;
            undo = item;
        } else if (item.action == @selector(redo:)) {
            if (redo) return false;
            redo = item;
        }
    }
    if (!undo || !redo) return false;
    undo.hidden = YES;
    redo.hidden = YES;
    undo.allowsKeyEquivalentWhenHidden = YES;
    redo.allowsKeyEquivalentWhenHidden = YES;
    return undo.hidden && redo.hidden && undo.allowsKeyEquivalentWhenHidden && redo.allowsKeyEquivalentWhenHidden;
}
