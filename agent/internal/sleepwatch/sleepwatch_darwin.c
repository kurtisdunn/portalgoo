//go:build darwin && cgo

#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/IOMessage.h>
#include <IOKit/pwr_mgt/IOPMLib.h>

extern void portalgooPowerEvent(int kind);

static io_connect_t rootPort;

static void powerCallback(void *refCon, io_service_t service, natural_t messageType, void *messageArgument) {
	switch (messageType) {
	case kIOMessageCanSystemSleep:
		IOAllowPowerChange(rootPort, (long)messageArgument);
		break;
	case kIOMessageSystemWillSleep:
		portalgooPowerEvent(1); // blocks until the agent has sent its notice, at most 15 s
		IOAllowPowerChange(rootPort, (long)messageArgument);
		break;
	case kIOMessageSystemHasPoweredOn:
		portalgooPowerEvent(2);
		break;
	}
}

int portalgooWatchPower(void) {
	IONotificationPortRef port;
	io_object_t notifier;
	rootPort = IORegisterForSystemPower(NULL, &port, powerCallback, &notifier);
	if (rootPort == 0) return -1;
	CFRunLoopAddSource(CFRunLoopGetCurrent(), IONotificationPortGetRunLoopSource(port), kCFRunLoopCommonModes);
	CFRunLoopRun();
	return 0;
}
