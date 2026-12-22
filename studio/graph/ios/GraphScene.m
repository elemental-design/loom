#import <UIKit/UIKit.h>

// Studio presents one scene. UIKit and eframe can finish creating their sides
// in either order, including when UIKit reconnects a discarded scene.
static __weak UIWindowScene *graphScene;
static __weak UIWindow *graphWindow;

static void attachGraphWindow(void) {
    UIWindowScene *scene = graphScene;
    UIWindow *window = graphWindow;
    if (!scene || !window) return;
    window.windowScene = scene;
    if (@available(iOS 26.0, *)) {
        window.frame = scene.effectiveGeometry.coordinateSpace.bounds;
    } else {
        window.frame = scene.coordinateSpace.bounds;
    }
    [window makeKeyAndVisible];
}

void LoomAttachGraphView(UIView *view) {
    graphWindow = view.window;
    attachGraphWindow();
}

void LoomGraphSafeArea(float insets[4]) {
    UIEdgeInsets safe = graphWindow.safeAreaInsets;
    insets[0] = safe.top;
    insets[1] = safe.right;
    insets[2] = safe.bottom;
    insets[3] = safe.left;
}

@interface LoomGraphSceneDelegate : UIResponder <UIWindowSceneDelegate>
@end

@implementation LoomGraphSceneDelegate
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session
      options:(UISceneConnectionOptions *)options {
    graphScene = (UIWindowScene *)scene;
    attachGraphWindow();
}

- (void)sceneDidDisconnect:(UIScene *)scene {
    if (graphScene == scene) graphScene = nil;
}
@end
