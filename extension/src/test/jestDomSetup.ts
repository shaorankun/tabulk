import '@testing-library/jest-dom';
import { resetChangeListeners } from './mockStorage';

// setupFiles cannot use beforeEach, so the storage listener registry is cleared from here.
// It runs before each test file's own beforeEach hooks, so a file that registers listeners
// in beforeEach is unaffected.
beforeEach(() => {
  resetChangeListeners();
});
