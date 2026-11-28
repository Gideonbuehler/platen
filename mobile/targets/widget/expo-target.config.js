/**
 * iOS home-screen widgets (WidgetKit), linked into the Xcode project by
 * @bacons/apple-targets at `expo prebuild`.
 *
 * The app writes everything the widgets show into the shared App Group (see
 * src/widgets/update.tsx); the widgets never talk to the server themselves.
 *
 * iOS 17 is the floor so the widgets can use containerBackground and
 * full-bleed photos without a second code path. On older iOS the app still
 * runs; the widgets just are not offered.
 */

/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'widget',
  name: 'PlatenWidgets',
  deploymentTarget: '17.0',
  colors: {
    $accent: '#8b7cf6',
    $widgetBackground: '#141418',
  },
  entitlements: {
    'com.apple.security.application-groups':
      config.ios.entitlements['com.apple.security.application-groups'],
  },
});
