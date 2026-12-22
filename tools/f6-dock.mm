#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <dlfcn.h>
#include <atomic>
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
struct Seen { NSScreen* screen; unsigned number; NSRect frame; double scale; NSDictionary* about; };
static std::vector<Seen> Look() {
  std::vector<Seen> all;
  for (NSScreen* screen in NSScreen.screens) all.push_back({screen, [screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue], screen.frame, screen.backingScaleFactor, screen.deviceDescription});
  return all;
}
static std::string Compare(const std::vector<Seen>& before, const std::vector<Seen>& after) {
  std::string line;
  for (const Seen& now : after) {
    const Seen *object = nullptr, *number = nullptr;
    for (const Seen& was : before) { if (was.screen == now.screen) object = &was; if (was.number == now.number) number = &was; }
    const Seen* was = object ?: number;
    line += "#" + std::to_string(now.number) + (object ? " SAME object" : number ? " NEW object, known number" : " NEW object, new number");
    if (was) line += std::string(NSEqualSizes(was->frame.size, now.frame.size) ? ", same size" : ", OTHER size") + (NSEqualPoints(was->frame.origin, now.frame.origin) ? ", same place" : ", OTHER place") + (was->scale == now.scale ? ", same scale" : ", OTHER scale") + ([was->about isEqual:now.about] ? ", same description" : ", OTHER description");
    line += "; ";
  }
  return line;
}
static std::vector<Seen> kept;
static std::atomic<int> slowest{0};
static std::atomic<long> rounds{0};
static std::string Details(NSScreen* screen) {
  unsigned number = [screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
  return NSStringFromRect(screen.visibleFrame).UTF8String + std::string(" ") + std::to_string(screen.minimumRefreshInterval) + " " + (screen.localizedName.UTF8String ?: "none") + " " + std::to_string(CGDisplayRotation(number)) + " " + std::to_string(CGDisplayIsBuiltin(number));
}
static std::string AllDetails() {
  std::string all;
  for (NSScreen* screen in NSScreen.screens) all += Details(screen) + " | ";
  return all;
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
    auto note = ^(NSNotification* n) { auto now = Look(); Say("NOTICE " + std::string(n.name.UTF8String) + ", now " + Areas()); Say("  since the last look: " + Compare(kept, now)); kept = now; };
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
    kept = Look();
    static std::vector<Seen> watched = kept;
    [NSTimer scheduledTimerWithTimeInterval:0.005 repeats:YES block:^(NSTimer*) {
      auto now = Look();
      bool swapped = now.size() != watched.size();
      for (size_t i = 0; !swapped && i < now.size(); i++) swapped = now[i].screen != watched[i].screen || !NSEqualRects(now[i].frame, watched[i].frame) || now[i].scale != watched[i].scale;
      if (swapped) Say("main sees: " + Compare(watched, now));
      watched = now;
    }];
    static std::string fresh;
    for (int i = 0; i < 3; i++) std::thread([i] {
      NSMutableArray<NSScreen*>* old = [NSMutableArray new];
      while (true) @autoreleasepool {
        for (NSScreen* screen in NSScreen.screens) if (![old containsObject:screen]) [old addObject:screen];
        for (NSScreen* screen in old) {
          double start = CACurrentMediaTime();
          Details(screen);
          int took = (CACurrentMediaTime() - start) * 1000;
          int most = slowest;
          while (took > most && !slowest.compare_exchange_weak(most, took)) {}
          rounds++;
        }
        if (i == 0) { std::string next = AllDetails(); std::lock_guard<std::mutex> hold(lock); fresh = next; }
        usleep(2000);
      }
    }).detach();
    static CGVirtualDisplay* second;
    auto add = ^(int serial, int width, int height) {
      CGVirtualDisplayDescriptor* about = [NSClassFromString(@"CGVirtualDisplayDescriptor") new];
      about.queue = dispatch_get_main_queue(); about.name = [NSString stringWithFormat:@"Ardia test display %d", serial];
      about.maxPixelsWide = 1920; about.maxPixelsHigh = 1080; about.sizeInMillimeters = CGSizeMake(600, 340);
      about.productID = 0xF6 + serial; about.vendorID = 0xF6F6; about.serialNum = serial;
      about.whitePoint = CGPointMake(0.3127, 0.3290); about.redPrimary = CGPointMake(0.64, 0.33); about.greenPrimary = CGPointMake(0.30, 0.60); about.bluePrimary = CGPointMake(0.15, 0.06);
      second = [[NSClassFromString(@"CGVirtualDisplay") alloc] initWithDescriptor:about];
    };
    auto resize = ^(int width, int height) {
      CGVirtualDisplaySettings* settings = [NSClassFromString(@"CGVirtualDisplaySettings") new];
      settings.modes = @[ [[NSClassFromString(@"CGVirtualDisplayMode") alloc] initWithWidth:width height:height refreshRate:60] ];
      [second applySettings:settings];
    };
    std::vector<std::pair<const char*, void (^)(void)>> steps = {
      {"Dock to the left", ^{ if (side) side(3, 2); }},
      {"Dock to the right", ^{ if (side) side(4, 2); }},
      {"Dock to the bottom", ^{ if (side) side(2, 2); }},
      {"Dock bigger", ^{ system("osascript -e 'tell application \"System Events\" to set dock size of dock preferences to 1' 2>&1 &"); }},
      {"Dock hides itself", ^{ system("osascript -e 'tell application \"System Events\" to set autohide of dock preferences to true' 2>&1 &"); }},
      {"Dock stays again", ^{ system("osascript -e 'tell application \"System Events\" to set autohide of dock preferences to false' 2>&1 &"); }},
      {"menu bar hides itself", ^{ system("osascript -e 'tell application \"System Events\" to set autohide menu bar of dock preferences to true' 2>&1 &"); }},
      {"menu bar stays again", ^{ system("osascript -e 'tell application \"System Events\" to set autohide menu bar of dock preferences to false' 2>&1 &"); }},
      {"second screen", ^{ add(7, 1920, 1080); resize(1920, 1080); }},
      {"second screen gets another resolution", ^{ resize(1280, 720); }},
      {"second screen back to the first resolution", ^{ resize(1920, 1080); }},
      {"Dock to the second screen", ^{
        CGRect on = CGDisplayBounds(second.displayID);
        for (int i = 0; i < 90; i++) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, i * 30 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ MoveTo(CGPointMake(CGRectGetMidX(on), i < 5 ? CGRectGetMidY(on) : CGRectGetMaxY(on) - 1)); });
      }},
      {"second screen gone", ^{ second = nil; }},
      {"another monitor of the same size", ^{ add(8, 1920, 1080); resize(1920, 1080); }},
      {"swap it at once for a third one", ^{ second = nil; add(9, 1920, 1080); resize(1920, 1080); }},
      {"it's gone too", ^{ second = nil; }},
      {"screens dark", ^{ system("pmset displaysleepnow"); }},
      {"screens on again", ^{ system("caffeinate -u -t 1 &"); }},
    };
    for (size_t i = 0; i < steps.size(); i++) {
      auto step = steps[i];
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (5 * i + 6) * NSEC_PER_SEC + 900 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        std::string right = AllDetails(), worker;
        { std::lock_guard<std::mutex> hold(lock); worker = fresh; }
        Say(std::string(worker == right ? "workers right at the end" : "WORKERS WRONG at the end: " + worker + " but main " + right) + ", slowest answer " + std::to_string(slowest.exchange(0)) + " ms, rounds " + std::to_string(rounds.load()));
      });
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
