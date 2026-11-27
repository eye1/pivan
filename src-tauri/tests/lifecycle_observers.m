// Compile/run as documented in docs/session-lifecycle-diagnostics.md.
// These in-process notifications never request host sleep or touch the operator app.
#import "../src/lifecycle_observers.m"
#include <assert.h>
#include <stdio.h>

static uint32_t received[16];
static unsigned count;
static void capture(uint32_t code) {
    assert(count < 16);
    received[count++] = code;
}

int main(void) {
    @autoreleasepool {
        NSNotificationCenter *workspace = [[NSNotificationCenter alloc] init];
        NSNotificationCenter *application = [[NSNotificationCenter alloc] init];
        NSArray *tokens = observe_lifecycle(workspace, application, capture);
        NSArray<NSNotificationName> *names = @[
            NSWorkspaceWillSleepNotification, NSWorkspaceDidWakeNotification,
            NSWorkspaceScreensDidSleepNotification, NSWorkspaceScreensDidWakeNotification,
            NSApplicationDidBecomeActiveNotification, NSApplicationDidResignActiveNotification,
            NSApplicationDidHideNotification, NSApplicationDidUnhideNotification,
        ];
        assert(tokens.count == 8);
        for (NSUInteger index = 0; index < names.count; index++) {
            NSNotificationCenter *right = index < 4 ? workspace : application;
            NSNotificationCenter *wrong = index < 4 ? application : workspace;
            [wrong postNotificationName:names[index] object:nil];
            assert(count == index);
            // Untrusted payloads must never cross the callback: only the closed code.
            [right postNotificationName:names[index] object:nil
                              userInfo:@{@"secret": @"must-not-be-forwarded"}];
            assert(count == index + 1);
            assert(received[index] == index);
        }
        [workspace postNotificationName:@"unknown" object:nil];
        [application postNotificationName:@"unknown" object:nil];
        assert(count == 8);
        for (id token in tokens) {
            [workspace removeObserver:token];
            [application removeObserver:token];
        }
        [workspace postNotificationName:NSWorkspaceDidWakeNotification object:nil];
        assert(count == 8);
        count = 0;
        id wake = observe_connection_wake(workspace, capture);
        [workspace postNotificationName:NSWorkspaceScreensDidWakeNotification object:nil];
        [application postNotificationName:NSWorkspaceDidWakeNotification object:nil];
        assert(count == 0);
        [workspace postNotificationName:NSWorkspaceDidWakeNotification object:nil
                              userInfo:@{@"ignored": @"payload"}];
        assert(count == 1 && received[0] == 0);
        [workspace removeObserver:wake];
        [workspace postNotificationName:NSWorkspaceDidWakeNotification object:nil];
        assert(count == 1);
        count = 0;
        BOOL observed = NO, online = YES;
        connection_path_changed(YES, &observed, &online, capture);
        assert(count == 0); // Initial availability is not restoration.
        connection_path_changed(NO, &observed, &online, capture);
        connection_path_changed(YES, &observed, &online, capture);
        connection_path_changed(YES, &observed, &online, capture);
        assert(count == 2 && received[0] == 2 && received[1] == 1);
        int64_t major = 0, minor = 0, patch = 0;
        pivan_lifecycle_os_version(&major, &minor, &patch);
        assert(major >= 10 && minor >= 0 && patch >= 0);
        printf("PASS: 8 lifecycle notifications, center isolation, closed payload, teardown; macOS %lld.%lld.%lld\n",
               (long long)major, (long long)minor, (long long)patch);
    }
    return 0;
}
