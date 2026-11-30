import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { showAlert } from './dialog';
import { canSkipTrashPrompt, openTrashPromptSettings, trashPromptSkipped } from './nativeMedia';

const OFFERED_KEY = 'platen.trashPromptOffered';

/** Resolves once the person has left the app (for Android's settings) and come back. */
function untilBackInApp(): Promise<void> {
  return new Promise((resolve) => {
    let left = false;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') left = true;
      else if (left) {
        subscription.remove();
        resolve();
      }
    });
  });
}

/**
 * Before the first delete from the phone: Android puts up its own "Allow
 * Platen to move this photo to trash?" every time, on top of Platen's own
 * question, unless the person allows Platen "media management". Offered once;
 * after that the switch lives in Settings.
 *
 * Resolves when the delete should go ahead: straight away for "Not now", or
 * once they are back from Android's settings, so the delete they asked for
 * still happens (without the extra dialog, if they switched it on).
 */
export async function offerToSkipTrashPrompt(): Promise<void> {
  if (!canSkipTrashPrompt() || trashPromptSkipped()) return;
  if ((await AsyncStorage.getItem(OFFERED_KEY).catch(() => null)) === '1') return;
  await AsyncStorage.setItem(OFFERED_KEY, '1').catch(() => {});

  await new Promise<void>((resolve) => {
    showAlert(
      'Stop Android asking every time?',
      'Android double-checks each time Platen moves a photo to the phone’s trash. ' +
        'Turn on “Allow media management” for Platen and it will not. ' +
        'Deleted photos still go to the trash for 30 days. You can change this later in Settings.',
      [
        { text: 'Not now', style: 'cancel', onPress: resolve },
        {
          text: 'Turn on',
          onPress: () => {
            if (openTrashPromptSettings()) void untilBackInApp().then(resolve);
            else resolve();
          },
        },
      ],
      { icon: 'shield-checkmark-outline', tone: 'accent' },
    );
  });
}
