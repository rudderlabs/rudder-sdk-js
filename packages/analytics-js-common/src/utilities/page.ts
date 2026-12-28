import { isIE11 } from './detect';

/**
 * Registers events to detect page leave scenarios
 * @param callback Callback function
 * @param avoidBfCacheOptimization When `true`, subscribes to the beforeunload event instead of pagehide, compromising on the bfcache optimization
 */
const onPageLeave = (
  callback: (isAccessible: boolean) => void,
  avoidBfCacheOptimization = false,
) => {
  // To ensure the callback is only called once even if more than one events
  // are fired at once.
  let pageLeft = false;
  let isAccessible = false;
  let isPageHiding = false;

  function handleOnLeave() {
    if (pageLeft) {
      return;
    }

    pageLeft = true;

    callback(isAccessible);

    // Reset pageLeft on the next tick
    // to ensure callback executes for other listeners
    // when closing an inactive browser tab.
    setTimeout(() => {
      pageLeft = false;
    }, 0);
  }

  // Catches the unloading of the page (e.g., closing the tab or navigating away).
  // Includes user actions like clicking a link, entering a new URL,
  // refreshing the page, or closing the browser tab.
  // Note that 'pagehide' is not supported in IE11, and 'beforeunload' affects bfcache optimization.
  // Register only one of them, as the callback would run twice otherwise.
  if (avoidBfCacheOptimization || isIE11()) {
    (globalThis as typeof window).addEventListener('beforeunload', () => {
      isAccessible = false;
      handleOnLeave();
    });
  } else {
    (globalThis as typeof window).addEventListener('pagehide', () => {
      isPageHiding = true;
      // A visible page gets 'visibilitychange' next. Leave the callback to it, as Firefox
      // can lose a beacon that is sent on 'pagehide' while the tab closes.
      if (document.visibilityState === 'hidden') {
        callback(false);
      }
      // Older Chromium versions fire 'blur' right before this, which must not hold up that callback
      pageLeft = false;
    });
  }

  // This is important for iOS Safari browser as it does not
  // fire the regular pagehide and visibilitychange events
  // when user goes to tablist view and closes the tab.
  (globalThis as typeof window).addEventListener('blur', () => {
    isAccessible = true;
    handleOnLeave();
  });

  (globalThis as typeof window).addEventListener('focus', () => {
    pageLeft = false;
  });

  // Catches visibility changes, such as switching tabs or minimizing the browser.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      isAccessible = !isPageHiding;
      handleOnLeave();
    } else {
      isPageHiding = false;
      pageLeft = false;
    }
  });
};

export { onPageLeave };
