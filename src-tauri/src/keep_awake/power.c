#include <IOKit/pwr_mgt/IOPMLib.h>

IOReturn pivan_acquire_idle_sleep_assertion(IOPMAssertionID *id) {
    return IOPMAssertionCreateWithName(kIOPMAssertPreventUserIdleSystemSleep,
                                      kIOPMAssertionLevelOn,
                                      CFSTR("Pivan: AI sessions are working"), id);
}

IOReturn pivan_release_idle_sleep_assertion(IOPMAssertionID id) {
    return IOPMAssertionRelease(id);
}
