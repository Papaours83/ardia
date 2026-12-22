#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <dlfcn.h>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

@interface CGVirtualDisplayDescriptor : NSObject
@property(retain) dispatch_queue_t queue;
@property(retain) NSString* name;
@property CGPoint whitePoint, redPrimary, greenPrimary, bluePrimary;
@property unsigned int maxPixelsWide, maxPixelsHigh, productID, vendorID, serialNum;
@property CGSize sizeInMillimeters;
@end
@interface CGVirtualDisplayMode : NSObject
- (instancetype)initWithWidth:(unsigned int)width height:(unsigned int)height refreshRate:(double)rate;
@end
@interface CGVirtualDisplaySettings : NSObject
@property(retain) NSArray* modes;
@property unsigned int hiDPI;
@end
@interface CGVirtualDisplay : NSObject
- (instancetype)initWithDescriptor:(CGVirtualDisplayDescriptor*)descriptor;
- (BOOL)applySettings:(CGVirtualDisplaySettings*)settings;
@property(readonly) unsigned int displayID;
@end

static std::mutex lock;
static double began;
static double Since() { return CACurrentMediaTime() * 1000 - began; }
static void Say(const std::string& line) {
  std::lock_guard<std::mutex> hold(lock);
  printf("  %6.0f ms  %s\n", Since(), line.c_str());
  fflush(stdout);
}
static std::string Areas() {
  NSMutableArray* parts = [NSMutableArray new];
  for (NSScreen* screen in NSScreen.screens) {
    NSRect all = screen.frame, free = screen.visibleFrame;
    [parts addObject:[NSString stringWithFormat:@"%.0fx%.0f left %.0f right %.0f bottom %.0f top %.0f", all.size.width, all.size.height, NSMinX(free) - NSMinX(all), NSMaxX(all) - NSMaxX(free), NSMinY(free) - NSMinY(all), NSMaxY(all) - NSMaxY(free)]];
  }
  return [parts componentsJoinedByString:@" | "].UTF8String;
}
template <typename F> static F Find(const char* name) {
  void* at = dlsym(RTLD_DEFAULT, name);
  if (!at) printf("  no %s on this macOS\n", name);
  return (F)at;
}
static void MoveTo(CGPoint to) {
  CGEventRef move = CGEventCreateMouseEvent(nullptr, kCGEventMouseMoved, to, kCGMouseButtonLeft);
  CGEventSetIntegerValueField(move, kCGMouseEventDeltaY, 20);
  CGEventPost(kCGHIDEventTap, move);
  CFRelease(move);
}

int main() {
  @autoreleasepool {
    dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW);
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    auto side = Find<void (*)(int, int)>("CoreDockSetOrientationAndPinning");
    auto hide = Find<void (*)(Boolean)>("CoreDockSetAutoHideEnabled");
    auto size = Find<void (*)(float)>("CoreDockSetTileSize");
    auto bar = Find<int (*)(int, bool)>("SLSSetMenuBarAutohideEnabled");
    auto connection = Find<int (*)()>("SLSMainConnectionID");
    auto note = ^(NSNotification* n) { Say("NOTICE " + std::string(n.name.UTF8String) + ", now " + Areas()); };
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidChangeScreenParametersNotification object:nil queue:nil usingBlock:note];
    [NSWorkspace.sharedWorkspace.notificationCenter addObserverForName:NSWorkspaceActiveSpaceDidChangeNotification object:nil queue:nil usingBlock:note];
    for (NSString* name in @[ @"com.apple.dock.prefchanged", @"AppleInterfaceMenuBarHidingChangedNotification" ])
      [NSDistributedNotificationCenter.defaultCenter addObserverForName:name object:nil queue:nil usingBlock:note];
    began = CACurrentMediaTime() * 1000;
    Say("start " + Areas());
    std::thread([] {
      std::string last;
      while (true) @autoreleasepool {
        std::string next = Areas();
        if (next != last) Say("worker sees " + next);
        last = next;
        usleep(5000);
      }
    }).detach();
    static CGVirtualDisplay* second;
    std::vector<std::pair<const char*, void (^)(void)>> steps = {
      {"Dock to the left", ^{ if (side) side(3, 2); }},
      {"Dock to the right", ^{ if (side) side(4, 2); }},
      {"Dock to the bottom", ^{ if (side) side(2, 2); }},
      {"Dock bigger", ^{ if (size) size(1.0f); }},
      {"Dock hides itself", ^{ if (hide) hide(true); }},
      {"Dock stays again", ^{ if (hide) hide(false); }},
      {"menu bar hides itself", ^{ if (bar && connection) bar(connection(), true); }},
      {"menu bar stays again", ^{ if (bar && connection) bar(connection(), false); }},
      {"second screen", ^{
        CGVirtualDisplayDescriptor* about = [NSClassFromString(@"CGVirtualDisplayDescriptor") new];
        about.queue = dispatch_get_main_queue(); about.name = @"Ardia test display";
        about.maxPixelsWide = 1920; about.maxPixelsHigh = 1080; about.sizeInMillimeters = CGSizeMake(600, 340);
        about.productID = 0xF6; about.vendorID = 0xF6F6; about.serialNum = 7;
        about.whitePoint = CGPointMake(0.3127, 0.3290); about.redPrimary = CGPointMake(0.64, 0.33); about.greenPrimary = CGPointMake(0.30, 0.60); about.bluePrimary = CGPointMake(0.15, 0.06);
        second = [[NSClassFromString(@"CGVirtualDisplay") alloc] initWithDescriptor:about];
        CGVirtualDisplaySettings* settings = [NSClassFromString(@"CGVirtualDisplaySettings") new];
        settings.modes = @[ [[NSClassFromString(@"CGVirtualDisplayMode") alloc] initWithWidth:1920 height:1080 refreshRate:60] ];
        [second applySettings:settings];
      }},
      {"Dock to the second screen", ^{
        CGRect on = CGDisplayBounds(second.displayID);
        for (int i = 0; i < 60; i++) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, i * 40 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ MoveTo(CGPointMake(CGRectGetMidX(on), i < 5 ? CGRectGetMidY(on) : CGRectGetMaxY(on) - 1)); });
      }},
      {"second screen gone", ^{ second = nil; }},
    };
    for (size_t i = 0; i < steps.size(); i++) {
      auto step = steps[i];
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (2 + 5 * i) * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        printf("== %s\n", step.first);
        began = CACurrentMediaTime() * 1000;
        step.second();
      });
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (2 + 5 * steps.size()) * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ exit(0); });
    [NSApp run];
  }
}
