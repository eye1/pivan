#import <Cocoa/Cocoa.h>
#import <Network/Network.h>
#include <dns_sd.h>
#include <poll.h>
#include <stdbool.h>
#include <stdint.h>
#include <time.h>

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
    static NSArray *tokens;
    if (!tokens) {
        tokens = observe_lifecycle([[NSWorkspace sharedWorkspace] notificationCenter],
                                   [NSNotificationCenter defaultCenter], callback);
    }
}

static id observe_connection_wake(NSNotificationCenter *center, LifecycleCallback callback) {
    return [center addObserverForName:NSWorkspaceDidWakeNotification object:nil
        queue:[NSOperationQueue mainQueue]
        usingBlock:^(__unused NSNotification *notification) { callback(0); }];
}

static void connection_path_changed(BOOL available, BOOL *observed, BOOL *online,
                                    LifecycleCallback callback) {
    if (!available || (*observed && !*online && available)) callback(available ? 1 : 2);
    *observed = YES;
    *online = available;
}

void pivan_connection_observe(LifecycleCallback callback) {
    static id wake;
    static nw_path_monitor_t monitor;
    if (monitor || wake) return;
    wake = observe_connection_wake([[NSWorkspace sharedWorkspace] notificationCenter], callback);
    if (@available(macOS 10.14, *)) {
        monitor = nw_path_monitor_create();
        __block BOOL observed = NO;
        __block BOOL online = YES;
        nw_path_monitor_set_update_handler(monitor, ^(nw_path_t path) {
            BOOL available = nw_path_get_status(path) == nw_path_status_satisfied;
            connection_path_changed(available, &observed, &online, callback);
        });
        nw_path_monitor_set_queue(monitor, dispatch_queue_create("com.pivan.connection-hints", DISPATCH_QUEUE_SERIAL));
        nw_path_monitor_start(monitor);
    }
}

static void connection_resolved(__unused DNSServiceRef service, DNSServiceFlags flags,
                                __unused uint32_t interface, DNSServiceErrorType error,
                                __unused const char *host, const struct sockaddr *address,
                                __unused uint32_t ttl, void *result) {
    if (error == kDNSServiceErr_NoError && (flags & kDNSServiceFlagsAdd) && address) {
        *(bool *)result = true;
    }
}

bool pivan_connection_resolve(const char *host) {
    DNSServiceRef query;
    bool resolved = false;
    if (DNSServiceGetAddrInfo(&query, kDNSServiceFlagsTimeout, 0, 0, host,
                              connection_resolved, &resolved) != kDNSServiceErr_NoError) {
        return false;
    }
    struct pollfd ready = { .fd = DNSServiceRefSockFD(query), .events = POLLIN };
    const uint64_t deadline = clock_gettime_nsec_np(CLOCK_MONOTONIC) + 2000000000ULL;
    while (!resolved) {
        uint64_t now = clock_gettime_nsec_np(CLOCK_MONOTONIC);
        if (now >= deadline) break;
        int remaining = (int)((deadline - now + 999999) / 1000000);
        if (poll(&ready, 1, remaining) <= 0 || !(ready.revents & POLLIN) ||
            DNSServiceProcessResult(query) != kDNSServiceErr_NoError) {
            break;
        }
    }
    DNSServiceRefDeallocate(query);
    return resolved;
}

void pivan_connection_fixture_wake(void) {
    [[[NSWorkspace sharedWorkspace] notificationCenter]
        postNotificationName:NSWorkspaceDidWakeNotification object:nil];
}

void pivan_lifecycle_os_version(int64_t *major, int64_t *minor, int64_t *patch) {
    NSOperatingSystemVersion version = [[NSProcessInfo processInfo] operatingSystemVersion];
    *major = version.majorVersion;
    *minor = version.minorVersion;
    *patch = version.patchVersion;
}
