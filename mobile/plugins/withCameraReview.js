const { AndroidConfig, withAndroidManifest } = require('@expo/config-plugins');

/**
 * Lets the camera open Platen when its thumbnail is tapped.
 *
 * Cameras ask for a gallery with a "review" action. app.json's intentFilters
 * can only name android.intent.action.* actions, and these two are not, so
 * they are added to the main activity here. The module in
 * modules/platen-media passes the photo on to the app.
 */
const ACTIONS = ['com.android.camera.action.REVIEW', 'android.provider.action.REVIEW'];

function reviewFilter(action) {
  return {
    action: [{ $: { 'android:name': action } }],
    category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
    data: [{ $: { 'android:mimeType': 'image/*' } }, { $: { 'android:mimeType': 'video/*' } }],
  };
}

module.exports = function withCameraReview(config) {
  return withAndroidManifest(config, (mod) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults);
    const filters = activity['intent-filter'] ?? [];
    const present = new Set(
      filters.flatMap((filter) => (filter.action ?? []).map((action) => action.$['android:name'])),
    );
    for (const action of ACTIONS) {
      if (!present.has(action)) filters.push(reviewFilter(action));
    }
    activity['intent-filter'] = filters;
    return mod;
  });
};
