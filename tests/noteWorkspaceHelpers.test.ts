import { describe, expect, it } from 'vitest';
import {
  computeCaretVisibleScrollTop,
  computeNoteTextareaHeight,
  shouldSyncExternalParagraphDraft,
} from '../src/utils/noteTextarea';

describe('noteTextarea helpers (BUG4 / BUG5 / BUG6)', () => {
  it('BUG4: computes minimal scrollTop adjustment to keep caret visible', () => {
    // Caret already comfortably visible -> unchanged
    expect(
      computeCaretVisibleScrollTop({
        currentScrollTop: 120,
        viewportHeight: 400,
        caretTopInScroll: 200,
        caretBottomInScroll: 222,
      }),
    ).toBe(120);

    // Caret moves below viewport bottom (with 24px bottom padding)
    expect(
      computeCaretVisibleScrollTop({
        currentScrollTop: 120,
        viewportHeight: 400,
        caretTopInScroll: 500,
        caretBottomInScroll: 522,
      }),
    ).toBe(146); // 522 - 400 + 24

    // Caret moves above viewport top (with 12px top padding)
    expect(
      computeCaretVisibleScrollTop({
        currentScrollTop: 200,
        viewportHeight: 400,
        caretTopInScroll: 180,
        caretBottomInScroll: 202,
      }),
    ).toBe(168); // 180 - 12

    // Never returns negative scrollTop
    expect(
      computeCaretVisibleScrollTop({
        currentScrollTop: 0,
        viewportHeight: 400,
        caretTopInScroll: 4,
        caretBottomInScroll: 26,
      }),
    ).toBe(0);
  });

  it('BUG5: guards local draft against stale external snapshot overwrites', () => {
    // Always sync when switching to a different paragraph ID
    expect(
      shouldSyncExternalParagraphDraft({
        paragraphIdChanged: true,
        isFocused: true,
        hasPendingSaveTimer: true,
        inFlightSaveCount: 2,
        isComposing: true,
      }),
    ).toBe(true);

    // Block overwrite during active focus, IME composition, pending debounce, or in-flight save
    expect(
      shouldSyncExternalParagraphDraft({
        paragraphIdChanged: false,
        isFocused: true,
        hasPendingSaveTimer: false,
        inFlightSaveCount: 0,
        isComposing: false,
      }),
    ).toBe(false);
    expect(
      shouldSyncExternalParagraphDraft({
        paragraphIdChanged: false,
        isFocused: false,
        hasPendingSaveTimer: false,
        inFlightSaveCount: 0,
        isComposing: true,
      }),
    ).toBe(false);
    expect(
      shouldSyncExternalParagraphDraft({
        paragraphIdChanged: false,
        isFocused: false,
        hasPendingSaveTimer: true,
        inFlightSaveCount: 0,
        isComposing: false,
      }),
    ).toBe(false);
    expect(
      shouldSyncExternalParagraphDraft({
        paragraphIdChanged: false,
        isFocused: false,
        hasPendingSaveTimer: false,
        inFlightSaveCount: 1,
        isComposing: false,
      }),
    ).toBe(false);

    // Allow sync once completely idle
    expect(
      shouldSyncExternalParagraphDraft({
        paragraphIdChanged: false,
        isFocused: false,
        hasPendingSaveTimer: false,
        inFlightSaveCount: 0,
        isComposing: false,
      }),
    ).toBe(true);
  });

  it('BUG6: prevents sub-pixel last-line clipping with ceil + 2px safety margin', () => {
    // Normal exact fit
    expect(computeNoteTextareaHeight(88, 88, 22)).toBe(88);
    // Respects minimum line height for empty paragraph
    expect(computeNoteTextareaHeight(0, 22, 22)).toBe(22);
    // Adds +2px safety margin when scrollHeight still exceeds clientHeight
    expect(computeNoteTextareaHeight(90.4, 90, 22)).toBe(93); // ceil(90.4) + 2 = 91 + 2
  });
});
