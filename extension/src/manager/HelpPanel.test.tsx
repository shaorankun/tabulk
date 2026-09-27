import { render, screen } from '@testing-library/react';
import { HelpPanel } from './HelpPanel';

test('hiện đủ các mục hướng dẫn chính', () => {
  render(<HelpPanel />);
  expect(screen.getByText('Hướng dẫn nhanh')).toBeInTheDocument();
  expect(screen.getByText(/grace period 120 giây/i)).toBeInTheDocument();
  // A regex, not an exact string: the body is now one catalog string with no inline <b>, so
  // no element's own text is "Đóng & giữ" on its own. The phrase is still what this asserts.
  expect(screen.getByText(/Đóng & giữ/)).toBeInTheDocument();
  expect(screen.getByText(/giữ tab \(keep\)/i)).toBeInTheDocument();
  expect(screen.getByText(/capture mode: auto \/ manual/i)).toBeInTheDocument();
  expect(screen.getByText(/restore style: native \/ flat/i)).toBeInTheDocument();
  expect(screen.getByText(/bind window ↔ session/i)).toBeInTheDocument();
});