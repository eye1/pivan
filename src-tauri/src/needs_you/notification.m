#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

#include <stdbool.h>
#include <stdatomic.h>

typedef void (*PivanNotifyClick)(const char *);

enum PivanNotifyResult {
    PivanNotifyDelivered = 0,
    PivanNotifyPermissionPending = 1,
    PivanNotifyPermissionDenied = 2,
    PivanNotifyNoIdentity = 3,
    PivanNotifySettingsUnknown = 4,
    PivanNotifyDeliveryUnknown = 5,
    PivanNotifyUnavailable = 6,
};

static NSString *const PivanNotifyTargetKey = @"pivanNeedsYouTarget";
static NSString *const PivanNotifyPrefix = @"pivan-needs-you-";
static NSString *pivan_notify_run;
static bool pivan_notify_has_identity;
static UNUserNotificationCenter *pivan_notify_center API_AVAILABLE(macos(10.14));
static PivanNotifyClick pivan_notify_click;

API_AVAILABLE(macos(10.14))
@interface PivanNeedsYouDelegate : NSObject <UNUserNotificationCenterDelegate>
@end

@implementation PivanNeedsYouDelegate
- (void)userNotificationCenter:(__unused UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))complete {
    if ([notification.request.identifier hasPrefix:pivan_notify_run]) {
        if (@available(macOS 11.0, *)) {
            complete(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList |
                     UNNotificationPresentationOptionSound);
            return;
        }
#if __MAC_OS_X_VERSION_MIN_REQUIRED < 110000
        complete(UNNotificationPresentationOptionAlert | UNNotificationPresentationOptionSound);
        return;
#endif
    }
    complete(0);
}

- (void)userNotificationCenter:(__unused UNUserNotificationCenter *)center
 didReceiveNotificationResponse:(UNNotificationResponse *)response
          withCompletionHandler:(void (^)(void))complete {
    UNNotificationRequest *request = response.notification.request;
    if ([request.identifier hasPrefix:PivanNotifyPrefix] &&
        [response.actionIdentifier isEqualToString:UNNotificationDefaultActionIdentifier]) {
        id payload = request.content.userInfo[PivanNotifyTargetKey];
        pivan_notify_click([payload isKindOfClass:NSString.class] ? [payload UTF8String] : NULL);
    }
    complete();
}
@end

API_AVAILABLE(macos(10.14))
static void pivan_needs_you_install_available(PivanNotifyClick clicked) {
    static PivanNeedsYouDelegate *delegate;
    NSBundle *bundle = NSBundle.mainBundle;
    if (!bundle.bundleIdentifier || ![bundle.bundlePath.pathExtension isEqualToString:@"app"]) {
        return;
    }
    pivan_notify_has_identity = true;
    @try {
        UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
        pivan_notify_run = [NSString stringWithFormat:@"%@%@-", PivanNotifyPrefix, NSUUID.UUID.UUIDString];
        pivan_notify_click = clicked;
        delegate = [PivanNeedsYouDelegate new];
        center.delegate = delegate;
        pivan_notify_center = center;
    } @catch (__unused NSException *exception) {
        NSLog(@"Pivan macOS notification center unavailable");
    }
}

void pivan_needs_you_install(PivanNotifyClick clicked) {
    if (@available(macOS 10.14, *)) pivan_needs_you_install_available(clicked);
}

static dispatch_time_t pivan_notify_deadline(void) {
    return dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC);
}

API_AVAILABLE(macos(10.14))
static enum PivanNotifyResult pivan_notify_authorize(UNUserNotificationCenter *center) {
    dispatch_semaphore_t received = dispatch_semaphore_create(0);
    __block UNAuthorizationStatus authorization;
    [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        authorization = settings ? settings.authorizationStatus : (UNAuthorizationStatus)-1;
        dispatch_semaphore_signal(received);
    }];
    if (dispatch_semaphore_wait(received, pivan_notify_deadline()) != 0) {
        return PivanNotifySettingsUnknown;
    }
    switch (authorization) {
        case UNAuthorizationStatusAuthorized:
        case UNAuthorizationStatusProvisional:
            return PivanNotifyDelivered;
        case UNAuthorizationStatusDenied:
            return PivanNotifyPermissionDenied;
        case UNAuthorizationStatusNotDetermined: {
            static atomic_bool requested;
            if (!atomic_exchange_explicit(&requested, true, memory_order_relaxed)) {
                [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                                       completionHandler:^(__unused BOOL granted, __unused NSError *error) {}];
            }
            return PivanNotifyPermissionPending;
        }
        default:
            return PivanNotifySettingsUnknown;
    }
}

API_AVAILABLE(macos(10.14))
static int pivan_needs_you_post_available(const char *title, const char *body, const char *target) {
    @autoreleasepool {
        UNUserNotificationCenter *center = pivan_notify_center;
        if (!center) return pivan_notify_has_identity ? PivanNotifySettingsUnknown : PivanNotifyNoIdentity;
        @try {
            enum PivanNotifyResult permission = pivan_notify_authorize(center);
            if (permission != PivanNotifyDelivered) return permission;
            UNMutableNotificationContent *content = [UNMutableNotificationContent new];
            content.title = [NSString stringWithUTF8String:title];
            content.body = [NSString stringWithUTF8String:body];
            content.sound = [UNNotificationSound soundNamed:@"pivan-needs-you.wav"];
            if (target) content.userInfo = @{ PivanNotifyTargetKey: [NSString stringWithUTF8String:target] };
            NSString *identifier = [pivan_notify_run stringByAppendingString:NSUUID.UUID.UUIDString];
            UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier
                                                                                    content:content trigger:nil];
            dispatch_semaphore_t received = dispatch_semaphore_create(0);
            __block enum PivanNotifyResult result = PivanNotifyDeliveryUnknown;
            [center addNotificationRequest:request withCompletionHandler:^(NSError *error) {
                if (!error) result = PivanNotifyDelivered;
                else if (error.code == UNErrorCodeNotificationsNotAllowed && [error.domain isEqualToString:UNErrorDomain])
                    result = PivanNotifyPermissionDenied;
                dispatch_semaphore_signal(received);
            }];
            if (dispatch_semaphore_wait(received, pivan_notify_deadline()) == 0) return result;
        } @catch (__unused NSException *exception) {
            return PivanNotifyDeliveryUnknown;
        }
        return PivanNotifyDeliveryUnknown;
    }
}

int pivan_needs_you_post(const char *title, const char *body, const char *target) {
    if (@available(macOS 10.14, *)) return pivan_needs_you_post_available(title, body, target);
    return PivanNotifyUnavailable;
}
