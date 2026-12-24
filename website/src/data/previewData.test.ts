import { describe, expect, it } from 'vitest';
import {
  closeToSaveSession,
  countSessionTabs,
  createInitialPreviewState,
  loadPreviewSession,
  restoreMissingTabs,
  toggleTabKeep,
  undoLastPreviewAction,
} from './previewData';

describe('previewData state transitions', () => {
  it('closes open tabs, updates today MB, and restores cleanly on undo', () => {
    const initial = createInitialPreviewState();
    const initialToday = initial.daily[initial.daily.length - 1].closedMb;

    const { next, closedCount, savedMb } = closeToSaveSession(initial, 'research');
    expect(closedCount).toBe(5);
    expect(savedMb).toBe(810);
    expect(next.totalSavedMb).toBe(initial.totalSavedMb + 810);
    expect(next.daily[next.daily.length - 1].closedMb).toBe(initialToday + 810);
    expect(next.undo).not.toBeNull();

    const research = next.sessions.find((s) => s.id === 'research')!;
    expect(countSessionTabs(research)).toEqual({ total: 6, open: 0 });

    const undone = undoLastPreviewAction(next);
    expect(undone.totalSavedMb).toBe(initial.totalSavedMb);
    expect(undone.daily[undone.daily.length - 1].closedMb).toBe(initialToday);
    expect(undone.undo).toBeNull();
    expect(countSessionTabs(undone.sessions.find((s) => s.id === 'research')!)).toEqual({
      total: 6,
      open: 5,
    });
  });

  it('restores missing tabs and adjusts net savings downward', () => {
    const initial = createInitialPreviewState();
    const { next, restoredCount } = restoreMissingTabs(initial, 'research');
    expect(restoredCount).toBe(1);
    expect(next.totalSavedMb).toBe(initial.totalSavedMb - 220);
    expect(countSessionTabs(next.sessions.find((s) => s.id === 'research')!)).toEqual({
      total: 6,
      open: 6,
    });
  });

  it('toggles keep flag for a single tab', () => {
    const initial = createInitialPreviewState();
    const updated = toggleTabKeep(initial, 'research', 't1');
    const tab = updated.sessions[0].groups[0].tabs[0];
    expect(tab.keep).toBe(true);
    expect(initial.sessions[0].groups[0].tabs[0].keep).toBe(false);
  });

  it('loads another session exclusively into the preview window', () => {
    const initial = createInitialPreviewState();
    const loaded = loadPreviewSession(initial, 'backend');
    expect(loaded.loadedSessionId).toBe('backend');
    expect(countSessionTabs(loaded.sessions.find((s) => s.id === 'research')!).open).toBe(0);
    expect(countSessionTabs(loaded.sessions.find((s) => s.id === 'backend')!).open).toBe(4);
  });
});
