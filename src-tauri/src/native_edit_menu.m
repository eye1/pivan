#import <AppKit/AppKit.h>
#include <stdbool.h>

// These fixed, app-owned titles identify the two explicit keyboard dispatchers.
// Keep their targets/actions/accelerators; only the unsafe visible rows hide.
bool pivan_hide_native_history_entries(void) {
    if (![NSThread isMainThread]) return false;
    NSMenu *edit = [[NSApp.mainMenu itemWithTitle:@"Edit"] submenu];
    if (!edit) return false;
    NSMenuItem *undo = [edit itemWithTitle:@"Undo"];
    NSMenuItem *redo = [edit itemWithTitle:@"Redo"];
    if (!undo || !redo) return false;
    undo.hidden = YES;
    redo.hidden = YES;
    undo.allowsKeyEquivalentWhenHidden = YES;
    redo.allowsKeyEquivalentWhenHidden = YES;
    return undo.hidden && redo.hidden && undo.allowsKeyEquivalentWhenHidden && redo.allowsKeyEquivalentWhenHidden;
}
