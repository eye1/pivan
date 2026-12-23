#include <CoreFoundation/CoreFoundation.h>
#include <CoreGraphics/CoreGraphics.h>
#include <IOKit/IOKitLib.h>
#include <IOKit/IOMessage.h>
#include <IOKit/ps/IOPSKeys.h>
#include <IOKit/ps/IOPowerSources.h>
#include <IOKit/pwr_mgt/IOPM.h>
#include <IOKit/pwr_mgt/IOPMLib.h>
#include <IOKit/pwr_mgt/IOPMLibDefs.h>
#include <dispatch/dispatch.h>
#include <signal.h>
#include <stdbool.h>
#include <unistd.h>

enum { LID_READY, LID_STOP, LID_POWER, LID_DISTURBED, LID_SLEPT };
enum { SOURCE_UNKNOWN, SOURCE_AC, SOURCE_BATTERY, SOURCE_UPS };

static void (*lid_event)(int);
static io_connect_t system_power;

static io_service_t root_domain(void) {
    return IOServiceGetMatchingService(MACH_PORT_NULL, IOServiceMatching("IOPMrootDomain"));
}

IOReturn pivan_set_lid_sleep_disabled(bool disabled) {
    static io_connect_t connection;
    if (!connection) {
        io_service_t root = root_domain();
        if (!root) return kIOReturnNotFound;
        IOReturn opened = IOServiceOpen(root, mach_task_self(), 0, &connection);
        IOObjectRelease(root);
        if (opened != kIOReturnSuccess) return opened;
    }
    uint64_t input = disabled ? 1 : 0;
    return IOConnectCallScalarMethod(connection, kPMSetClamshellSleepState, &input, 1, NULL, NULL);
}

int pivan_power_source(void) {
    CFTypeRef info = IOPSCopyPowerSourcesInfo();
    if (!info) return SOURCE_UNKNOWN;
    CFStringRef type = IOPSGetProvidingPowerSourceType(info);
    int source = SOURCE_UNKNOWN;
    if (type && CFEqual(type, CFSTR(kIOPMACPowerKey))) source = SOURCE_AC;
    else if (type && CFEqual(type, CFSTR(kIOPMBatteryPowerKey))) source = SOURCE_BATTERY;
    else if (type && CFEqual(type, CFSTR(kIOPMUPSPowerKey))) source = SOURCE_UPS;
    CFRelease(info);
    return source;
}

static bool lid_closed(void) {
    io_service_t root = root_domain();
    if (!root) return false;
    CFTypeRef value =
        IORegistryEntryCreateCFProperty(root, CFSTR(kAppleClamshellStateKey), kCFAllocatorDefault, 0);
    IOObjectRelease(root);
    if (!value) return false;
    bool closed = CFGetTypeID(value) == CFBooleanGetTypeID() && CFBooleanGetValue(value);
    CFRelease(value);
    return closed;
}

static void stop_requested(void *context) {
    (void)context;
    lid_event(LID_STOP);
}

static void power_source_changed(void *context) {
    (void)context;
    lid_event(LID_POWER);
}

static void system_power_changed(void *context, io_service_t service, natural_t type, void *argument) {
    (void)context;
    (void)service;
    if (type == kIOMessageSystemWillSleep && lid_closed() && pivan_power_source() == SOURCE_AC)
        lid_event(LID_SLEPT);
    if (type == kIOMessageSystemWillSleep || type == kIOMessageCanSystemSleep)
        IOAllowPowerChange(system_power, (long)argument);
    if (type == kIOMessageSystemHasPoweredOn) lid_event(LID_DISTURBED);
}

static void display_changed(CGDirectDisplayID display, CGDisplayChangeSummaryFlags flags,
                            void *context) {
    (void)display;
    (void)context;
    if (!(flags & kCGDisplayBeginConfigurationFlag)) lid_event(LID_DISTURBED);
}

static void stop_on(dispatch_source_type_t type, uintptr_t handle, unsigned long mask) {
    dispatch_source_t source =
        dispatch_source_create(type, handle, mask, dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0));
    if (!source) return;
    dispatch_source_set_event_handler_f(source, stop_requested);
    dispatch_resume(source);
}

void pivan_lid_watch(int parent, void (*event)(int)) {
    lid_event = event;
    const int signals[] = {SIGTERM, SIGINT, SIGHUP};
    for (size_t i = 0; i < sizeof signals / sizeof *signals; i++) {
        signal(signals[i], SIG_IGN);
        stop_on(DISPATCH_SOURCE_TYPE_SIGNAL, (uintptr_t)signals[i], 0);
    }
    stop_on(DISPATCH_SOURCE_TYPE_PROC, (uintptr_t)parent, DISPATCH_PROC_EXIT);

    CFRunLoopSourceRef power = IOPSNotificationCreateRunLoopSource(power_source_changed, NULL);
    if (power) CFRunLoopAddSource(CFRunLoopGetCurrent(), power, kCFRunLoopDefaultMode);
    IONotificationPortRef port = NULL;
    io_object_t notifier = IO_OBJECT_NULL;
    system_power = IORegisterForSystemPower(NULL, &port, system_power_changed, &notifier);
    if (system_power)
        CFRunLoopAddSource(CFRunLoopGetCurrent(), IONotificationPortGetRunLoopSource(port),
                           kCFRunLoopDefaultMode);
    CGDisplayRegisterReconfigurationCallback(display_changed, NULL);

    event(LID_READY);
    if (parent <= 1 || getppid() != parent) event(LID_STOP);
    CFRunLoopRun();
}
