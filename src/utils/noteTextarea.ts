export interface AutoResizeOptions {
  keepCaretVisible?: boolean;
  bottomPaddingPx?: number;
  topPaddingPx?: number;
}

export interface ScrollAdjustmentInput {
  currentScrollTop: number;
  viewportHeight: number;
  caretTopInScroll: number;
  caretBottomInScroll: number;
  bottomPaddingPx?: number;
  topPaddingPx?: number;
}

/**
 * Pure helper for BUG4: calculates the minimal scrollTop adjustment needed so
 * the active caret stays comfortably inside the scroll viewport without jumping
 * back to the top when editing long notes.
 */
export function computeCaretVisibleScrollTop({
  currentScrollTop,
  viewportHeight,
  caretTopInScroll,
  caretBottomInScroll,
  bottomPaddingPx = 24,
  topPaddingPx = 12,
}: ScrollAdjustmentInput): number {
  const safeCurrent = Math.max(0, currentScrollTop);
  if (viewportHeight <= 0) return safeCurrent;

  const visibleTop = safeCurrent + topPaddingPx;
  const visibleBottom = safeCurrent + viewportHeight - bottomPaddingPx;

  if (caretBottomInScroll > visibleBottom) {
    return Math.max(0, caretBottomInScroll - viewportHeight + bottomPaddingPx);
  }
  if (caretTopInScroll < visibleTop) {
    return Math.max(0, caretTopInScroll - topPaddingPx);
  }
  return safeCurrent;
}

/**
 * Pure helper for BUG6: computes final textarea height preventing sub-pixel
 * rounding clip of the last line at high DPI.
 */
export function computeNoteTextareaHeight(
  scrollHeight: number,
  clientHeightAfterApply: number,
  minLineHeight: number,
): number {
  const base = Math.max(minLineHeight, Math.ceil(scrollHeight));
  if (scrollHeight > clientHeightAfterApply) {
    return Math.ceil(scrollHeight) + 2;
  }
  return base;
}

/**
 * Pure helper for BUG5: determines whether an incoming external snapshot of
 * `paragraph.content` is allowed to overwrite the row's local `draft`.
 */
export function shouldSyncExternalParagraphDraft(params: {
  paragraphIdChanged: boolean;
  isFocused: boolean;
  hasPendingSaveTimer: boolean;
  inFlightSaveCount: number;
  isComposing: boolean;
}): boolean {
  if (params.paragraphIdChanged) return true;
  if (params.isFocused) return false;
  if (params.isComposing) return false;
  if (params.hasPendingSaveTimer) return false;
  if (params.inFlightSaveCount > 0) return false;
  return true;
}

/**
 * Pure helper for BUG4: estimates the caret Y offset inside a textarea using
 * explicit newline line breaks and average wrapping against inner width.
 */
function estimateCaretOffsetTopInTextarea(
  el: HTMLTextAreaElement,
  lineHeightPx: number,
): number {
  const pos = el.selectionEnd ?? el.value.length;
  const before = el.value.slice(0, pos);
  const style = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
  const fontSize = style ? parseFloat(style.fontSize) || 14 : 14;
  const innerWidth = Math.max(80, el.clientWidth);

  const measureVisualWidthPx = (segment: string): number => {
    let px = 0;
    for (let i = 0; i < segment.length; i += 1) {
      px += segment.charCodeAt(i) > 0x7f ? fontSize : fontSize * 0.58;
    }
    return px;
  };

  let visualLinesBefore = 0;
  const rawLines = before.split('\n');
  for (let i = 0; i < rawLines.length - 1; i += 1) {
    const linePx = measureVisualWidthPx(rawLines[i]);
    visualLinesBefore += Math.max(1, Math.ceil(linePx / innerWidth));
  }
  const lastSegment = rawLines[rawLines.length - 1] ?? '';
  visualLinesBefore += Math.floor(measureVisualWidthPx(lastSegment) / innerWidth);

  const rawTop = visualLinesBefore * lineHeightPx;
  const maxTop = Math.max(0, el.scrollHeight - lineHeightPx);
  return Math.min(rawTop, maxTop);
}

function findNoteScrollContainer(el: HTMLElement): HTMLElement | null {
  return el.closest('.workspace-scroll') as HTMLElement | null;
}

/**
 * Auto-resizes a note textarea (BUG4 + BUG6):
 * 1. Saves scrollParent.scrollTop before collapsing height to '0px'
 * 2. Measures full scrollHeight and adds +2px safety margin if still clipped
 * 3. Synchronously restores prevScrollTop to stop the browser resetting to 0
 * 4. Optionally nudges scrollTop to keep the caret visible while typing/entering
 */
export function autoResizeNoteTextarea(
  el: HTMLTextAreaElement | null,
  minLineHeight: number,
  options?: AutoResizeOptions,
): void {
  if (!el) return;
  const scrollParent = findNoteScrollContainer(el);
  const prevScrollTop = scrollParent ? scrollParent.scrollTop : 0;

  el.style.height = '0px';
  const measuredScrollHeight = el.scrollHeight;
  let nextHeight = Math.max(minLineHeight, Math.ceil(measuredScrollHeight));
  el.style.height = `${nextHeight}px`;

  if (el.scrollHeight > el.clientHeight) {
    nextHeight = computeNoteTextareaHeight(el.scrollHeight, el.clientHeight, minLineHeight);
    el.style.height = `${nextHeight}px`;
  }
  el.scrollTop = 0;

  if (scrollParent) {
    // Restore scrollTop BEFORE measuring bounding rects so browser clamping during height='0px' never double-counts scrollTop
    scrollParent.scrollTop = prevScrollTop;
    const restoredScrollTop = scrollParent.scrollTop;
    let targetScrollTop = restoredScrollTop;
    if (options?.keepCaretVisible) {
      const parentRect = scrollParent.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const elTopInScroll = elRect.top - parentRect.top + restoredScrollTop;
      const caretOffsetTop = estimateCaretOffsetTopInTextarea(el, minLineHeight);
      const caretTopInScroll = elTopInScroll + caretOffsetTop;
      const caretBottomInScroll = caretTopInScroll + minLineHeight;
      targetScrollTop = computeCaretVisibleScrollTop({
        currentScrollTop: restoredScrollTop,
        viewportHeight: scrollParent.clientHeight,
        caretTopInScroll,
        caretBottomInScroll,
        bottomPaddingPx: options.bottomPaddingPx ?? 24,
        topPaddingPx: options.topPaddingPx ?? 12,
      });
    }
    scrollParent.scrollTop = targetScrollTop;
  }
}

/**
 * Copies plain text using Clipboard API with execCommand fallback for WebView2 edge cases.
 */
export async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document === 'undefined') return false;
  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.left = '-9999px';
  helper.style.top = '0';
  helper.style.opacity = '0';
  document.body.appendChild(helper);
  try {
    helper.select();
    helper.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(helper);
  }
}
