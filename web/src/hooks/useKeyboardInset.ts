import { useEffect, useState } from 'react';

/**
 * How much of the bottom of the page the on-screen keyboard covers, in CSS
 * pixels; 0 without one.
 *
 * iPhones slide the keyboard over the page without resizing it, so something
 * fixed to the bottom ends up underneath. The visual viewport is the part
 * still showing: what is left below it is the keyboard.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const measure = () => {
      const covered = window.innerHeight - viewport.height - viewport.offsetTop;
      // Pinched in, the viewport is smaller for another reason; and a toolbar
      // sliding away covers a little without being a keyboard.
      setInset(viewport.scale > 1.01 || covered < 60 ? 0 : Math.round(covered));
    };
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
    };
  }, []);

  return inset;
}
