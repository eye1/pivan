#import <Cocoa/Cocoa.h>
#import <objc/runtime.h>
#include <stdbool.h>
#include <stdint.h>

typedef bool (*QuitCallback)(uint32_t, uint32_t, uint32_t);
static QuitCallback quit_callback;

static NSApplicationTerminateReply should_terminate(__unused id delegate, __unused SEL selector, __unused NSApplication *sender) {
    NSAppleEventDescriptor *event = [[NSAppleEventManager sharedAppleEventManager] currentAppleEvent];
    NSAppleEventDescriptor *reason = [event paramDescriptorForKeyword:kAEQuitReason];
    uint32_t reason_code = reason ? ([reason typeCodeValue] ?: UINT32_MAX) : 0;
    if (quit_callback && quit_callback([event eventClass], [event eventID], reason_code)) {
        return NSTerminateCancel;
    }
    return NSTerminateNow;
}

bool pivan_quit_install(QuitCallback callback) {
    id delegate = [NSApp delegate];
    if (!delegate) return false;
    Class delegate_class = object_getClass(delegate);
    SEL selector = @selector(applicationShouldTerminate:);
    if (class_getInstanceMethod(delegate_class, selector)) return false;
    if (!class_addMethod(delegate_class, selector, (IMP)should_terminate, "Q@:@")) return false;
    quit_callback = callback;
    return true;
}
