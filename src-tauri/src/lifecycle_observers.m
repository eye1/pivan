// Production-only facts: no power requests, recovery actions or notification payloads.
#import <Cocoa/Cocoa.h>
#include <stdint.h>

typedef void (*LifecycleCallback)(uint32_t);

static NSArray *observe_lifecycle(NSNotificationCenter *workspace,
                                  NSNotificationCenter *application,
                                  LifecycleCallback callback) {
    NSArray<NSNotificationName> *names = @[
        NSWorkspaceWillSleepNotification,
        NSWorkspaceDidWakeNotification,
        NSWorkspaceScreensDidSleepNotification,
        NSWorkspaceScreensDidWakeNotification,
        NSApplicationDidBecomeActiveNotification,
        NSApplicationDidResignActiveNotification,
        NSApplicationDidHideNotification,
        NSApplicationDidUnhideNotification,
    ];
    NSMutableArray *tokens = [NSMutableArray array];
    for (NSUInteger index = 0; index < names.count; index++) {
        NSNotificationCenter *center = index < 4 ? workspace : application;
        id token = [center addObserverForName:names[index]
                                     object:nil
                                      queue:[NSOperationQueue mainQueue]
                                 usingBlock:^(__unused NSNotification *notification) {
            callback((uint32_t)index);
        }];
        [tokens addObject:token];
    }
    return tokens;
}

void pivan_lifecycle_observe(LifecycleCallback callback) {
    // Native setup owns this main-thread, once-only registration for process lifetime.
    static NSArray *tokens;
    if (!tokens) {
        tokens = observe_lifecycle([[NSWorkspace sharedWorkspace] notificationCenter],
                                   [NSNotificationCenter defaultCenter], callback);
    }
}

void pivan_lifecycle_os_version(int64_t *major, int64_t *minor, int64_t *patch) {
    NSOperatingSystemVersion version = [[NSProcessInfo processInfo] operatingSystemVersion];
    *major = version.majorVersion;
    *minor = version.minorVersion;
    *patch = version.patchVersion;
}
