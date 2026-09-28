import { render, screen } from '@testing-library/react';
import { HelpPanel } from './HelpPanel';

test('renders all the main help items', () => {
  render(<HelpPanel />);
  expect(screen.getByText('Hướng dẫn nhanh')).toBeInTheDocument();
  expect(screen.getByText(/grace period 120 giây/i)).toBeInTheDocument();
  // A regex, not an exact string: the body is now one catalog string with no inline <b>, so
  // no element's own text is the close-and-keep label by itself — the phrase is still what
  // this asserts, so match it loosely.
  expect(screen.getByText(/Đóng & giữ/)).toBeInTheDocument();
  expect(screen.getByText(/giữ tab \(keep\)/i)).toBeInTheDocument();
  expect(screen.getByText(/capture mode: auto \/ manual/i)).toBeInTheDocument();
  expect(screen.getByText(/restore style: native \/ flat/i)).toBeInTheDocument();
  expect(screen.getByText(/bind window ↔ session/i)).toBeInTheDocument();
});