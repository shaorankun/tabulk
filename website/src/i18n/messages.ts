export type Lang = 'en' | 'vi';

export const en = {
  // Header
  'nav.features': 'Features',
  'nav.install': 'Install',
  'nav.github': 'GitHub',
  'nav.themeToLight': 'Light',
  'nav.themeToDark': 'Dark',
  'nav.themeAria': 'Switch color theme',
  'nav.langAria': 'Switch language',

  // Hero
  'hero.eyebrow': '// CHROME & EDGE · MANIFEST V3 · OPEN SOURCE',
  'hero.titleLine1': 'Close a hundred tabs.',
  'hero.titleLine2': 'Keep your place.',
  'hero.subtitle':
    'Tabulk turns every browser window into a named, restorable workspace. Save open groups, suspend background tabs to cut RAM, split large groups with AI embeddings, and undo any destructive action.',
  'hero.ctaDownload': 'Download .zip (GitHub)',
  'hero.ctaStore': 'Chrome Web Store · Soon',
  'hero.ctaSource': 'View source on GitHub',
  'hero.meta': 'MIT License · Cloud, Local-only, or Self-hosted · Bilingual EN / VI · No tracking',
  'hero.specTitle': 'System profile',
  'hero.specPlatformLabel': 'Platform',
  'hero.specPlatformValue': 'Chrome & Edge · MV3',
  'hero.specStackLabel': 'Stack',
  'hero.specStackValue': 'TS · NestJS · FastAPI',
  'hero.specSearchLabel': 'Search',
  'hero.specSearchValue': 'pgvector + keyword',
  'hero.specHostingLabel': 'Hosting',
  'hero.specHostingValue': 'Cloud · Local · Docker',
  'hero.specVersionLabel': 'Release',
  'hero.specVersionValue': 'v0.4.0 · MIT',

  // Interactive Preview
  'preview.sectionLabel': 'Interactive preview',
  'preview.hint': 'Local sample state — try switching sessions, Close-to-save, or Undo.',
  'preview.tabManager': 'Manager',
  'preview.tabPopup': 'Popup',
  'preview.tabConsole': 'RAM Console',
  'preview.railHeader': 'Sessions',
  'preview.railLoaded': 'LOADED',
  'preview.railDormant': 'DORMANT',
  'preview.loadBtn': 'Load',
  'preview.searchPlaceholder': 'Filter tabs by title or domain…',
  'preview.searchAria': 'Filter preview tabs',
  'preview.noSearchMatches': 'No tabs match "{query}".',
  'preview.tabsCount': '{count} tabs',
  'preview.openCount': '{count} open',
  'preview.keepOn': 'Keep tab pinned when closed',
  'preview.keepOff': 'Stop keeping tab',
  'preview.statusOpen': 'Open',
  'preview.statusKept': 'Closed · kept',
  'preview.statusClosed': 'Closed · saved',
  'preview.actionCloseToSave': 'Close-to-save',
  'preview.actionRestoreMissing': 'Restore missing',
  'preview.actionSyncNow': 'Sync now',
  'preview.actionSynced': 'Synced',
  'preview.popupBound': 'Loaded workspace',
  'preview.popupFoot': 'v0.4.0 · sample preview',
  'preview.popupNote': 'Every action here updates the Manager and RAM Console live.',
  'preview.consoleTitle': 'RAM Savings Console',
  'preview.consoleSubtitle': 'Estimated memory removed across closed and suspended tabs.',
  'preview.consoleTotal': 'Total saved',
  'preview.consoleToday': 'Today',
  'preview.consoleOpenNow': 'Open in window',
  'preview.consoleChartLabel': '7-day RAM savings (MB)',
  'preview.consoleLegendClosed': 'Closed',
  'preview.consoleLegendSuspended': 'Suspended',
  'preview.consoleTopDomains': 'Top domains',
  'preview.toastClosed': 'Closed {count} tabs — saved ~{mb} MB',
  'preview.toastRestored': 'Restored {count} missing tabs',
  'preview.toastSynced': 'Snapshot saved locally in preview',
  'preview.toastLoaded': 'Loaded "{name}" into this window',
  'preview.toastNothingClose': 'No open tabs left in this session',
  'preview.toastNothingRestore': 'All tabs in this session are already open',
  'preview.undo': 'Undo',
  'preview.dismiss': 'Dismiss',

  // Capabilities
  'cap.sectionLabel': 'Capabilities',
  'cap.heading': 'Built for people who keep tabs as working state.',
  'cap.01.title': 'Window = Workspace',
  'cap.01.body':
    'One session loads into one window. Switching captures the outgoing window first, keeps your place, and prevents unrelated tabs from mixing together.',
  'cap.02.title': 'AI Auto-Split & Hybrid Search',
  'cap.02.body':
    'Self-hosted sentence embeddings split large groups into named topics and power cross-session search with time filters — falling back cleanly to keywords when offline.',
  'cap.03.title': 'RAM Suspension & Accounting',
  'cap.03.body':
    'Background tabs commit before being discarded on load so URLs and titles survive. Close-to-save, duplicate cleanup, and suspension report estimated MB saved per domain.',
  'cap.04.title': 'Reversible Undo / Redo',
  'cap.04.body':
    'Destructive actions stay undoable from the toast or History panel across both server-logged deletions (tab, group, session, split) and Chrome-only tab actions.',
  'cap.05.title': 'Native Chrome Tab Groups',
  'cap.05.body':
    'Group names and colour rules are recorded on capture and recreated on restore, with a flat restore option, window sort, and stale-tab archiving into an Archived group.',
  'cap.06.title': 'Bilingual & Self-Hosted',
  'cap.06.body':
    'Vietnamese and English switch live without reloading. Sign in to the free hosted backend for multi-device sync, use local-only offline storage with JSON export/import, or self-host your own NestJS + Postgres instance.',

  // Install Guide
  'install.sectionLabel': 'Install',
  'install.heading': 'No store fee required. Install in under a minute.',
  'install.tabManual': 'Manual Chrome / Edge (.zip)',
  'install.tabSelfHost': 'Self-Host Backend',
  'install.step1Title': 'Download and unzip the release',
  'install.step1Body':
    'Grab the latest built extension archive from GitHub Releases and extract it into a permanent folder on your computer.',
  'install.step1Link': 'Open GitHub Releases',
  'install.step2Title': 'Enable Developer mode',
  'install.step2Body':
    'Open chrome://extensions (or edge://extensions in Microsoft Edge) and toggle Developer mode on in the top-right corner.',
  'install.step3Title': 'Drag the folder onto the page',
  'install.step3Body':
    'Drag and drop the extracted folder anywhere onto the Extensions page — or click Load unpacked and pick the folder containing manifest.json.',
  'install.step4Title': 'Pin to toolbar & open',
  'install.step4Body':
    'Click the puzzle icon in Chrome’s top-right toolbar, pin Tabulk, then click its yellow icon to save or restore your window.',
  'install.demoLabel': 'Visual walkthrough',
  'install.demoPause': 'Pause',
  'install.demoPlay': 'Play',
  'install.demoStep1Caption': 'Download tabulk-v0.4.0.zip from Releases, then extract it into a normal folder',
  'install.demoStep2Caption': 'Type chrome://extensions in the address bar and click Developer mode (top-right)',
  'install.demoStep3Caption': 'Drag the extracted folder onto Chrome (or click Load unpacked) — Tabulk installs immediately',
  'install.demoStep4Caption': 'Click the puzzle icon, pin Tabulk to Chrome’s toolbar, then click it to open the popup',
  'install.demoExtractAction': 'Extract All…',
  'install.demoExtractWarn': 'Unzip first — do not drag the .zip',
  'install.demoSearchExt': 'Search extensions',
  'install.demoDropInstall': 'Drop to install',
  'install.demoExtMenuTitle': 'Extensions',
  'install.demoPopupReady': 'Window ready',
  'install.demoExplorerTitle': 'Downloads',
  'install.demoDevMode': 'Developer mode',
  'install.demoLoadUnpacked': 'Load unpacked',
  'install.demoInstalled': 'Enabled · v0.4.0',
  'install.noteTitle': 'Transparency note',
  'install.noteBody':
    'Chrome may occasionally show a "Disable developer mode extensions" reminder for unpacked installs; dismiss it to keep using Tabulk. Out of the box, Tabulk connects to the free hosted backend (first request after idle wakes it in ~30–60s) — or click "Use locally" in the popup to stay 100% offline.',
  'install.selfHostIntro':
    'Run Postgres (pgvector), Redis, the NestJS API, and the FastAPI embedding service locally with one Compose command. Point the extension Settings to http://localhost:3000.',
  'install.copy': 'Copy',
  'install.copied': 'Copied',
  'install.copyAria': 'Copy commands to clipboard',
  'install.readmeLink': 'Read full setup guide on GitHub',

  // Footer
  'footer.tagline': 'Tabulk — Window-scoped tab session manager',
  'footer.license': 'MIT License',
  'footer.repo': 'GitHub',
  'footer.releases': 'Releases',
  'footer.issues': 'Issues',
  'footer.privacy': 'Privacy Policy (coming with Store listing)',
} as const;

export type MessageKey = keyof typeof en;

export const vi: Record<MessageKey, string> = {
  // Header
  'nav.features': 'Tính năng',
  'nav.install': 'Cài đặt',
  'nav.github': 'GitHub',
  'nav.themeToLight': 'Sáng',
  'nav.themeToDark': 'Tối',
  'nav.themeAria': 'Đổi giao diện sáng tối',
  'nav.langAria': 'Đổi ngôn ngữ',

  // Hero
  'hero.eyebrow': '// CHROME & EDGE · MANIFEST V3 · MÃ NGUỒN MỞ',
  'hero.titleLine1': 'Đóng cả trăm tab.',
  'hero.titleLine2': 'Giữ nguyên chỗ làm việc.',
  'hero.subtitle':
    'Tabulk biến mỗi cửa sổ trình duyệt thành một không gian làm việc đặt tên và khôi phục được. Lưu nhóm tab, cho tab nền ngủ để giảm RAM, tự tách nhóm bằng AI embedding và hoàn tác mọi thao tác xóa.',
  'hero.ctaDownload': 'Tải .zip (GitHub)',
  'hero.ctaStore': 'Chrome Web Store · Sắp ra mắt',
  'hero.ctaSource': 'Xem mã nguồn trên GitHub',
  'hero.meta': 'Giấy phép MIT · Cloud, Cục bộ hoặc Tự host · Song ngữ EN / VI · Không theo dõi',
  'hero.specTitle': 'Thông số hệ thống',
  'hero.specPlatformLabel': 'Nền tảng',
  'hero.specPlatformValue': 'Chrome & Edge · MV3',
  'hero.specStackLabel': 'Kiến trúc',
  'hero.specStackValue': 'TS · NestJS · FastAPI',
  'hero.specSearchLabel': 'Tìm kiếm',
  'hero.specSearchValue': 'pgvector + từ khóa',
  'hero.specHostingLabel': 'Vận hành',
  'hero.specHostingValue': 'Cloud · Cục bộ · Docker',
  'hero.specVersionLabel': 'Phiên bản',
  'hero.specVersionValue': 'v0.4.0 · MIT',

  // Interactive Preview
  'preview.sectionLabel': 'Bản xem trước tương tác',
  'preview.hint': 'Dữ liệu mẫu chạy trên máy — thử đổi session, Close-to-save hoặc Hoàn tác.',
  'preview.tabManager': 'Manager',
  'preview.tabPopup': 'Popup',
  'preview.tabConsole': 'RAM Console',
  'preview.railHeader': 'Các phiên',
  'preview.railLoaded': 'ĐANG MỞ',
  'preview.railDormant': 'ĐANG LƯU',
  'preview.loadBtn': 'Nạp',
  'preview.searchPlaceholder': 'Lọc tab theo tiêu đề hoặc tên miền…',
  'preview.searchAria': 'Lọc tab trong bản xem trước',
  'preview.noSearchMatches': 'Không có tab nào khớp "{query}".',
  'preview.tabsCount': '{count} tab',
  'preview.openCount': '{count} đang mở',
  'preview.keepOn': 'Giữ lại tab khi đóng',
  'preview.keepOff': 'Bỏ giữ tab',
  'preview.statusOpen': 'Đang mở',
  'preview.statusKept': 'Đã đóng · giữ lại',
  'preview.statusClosed': 'Đã đóng · đã lưu',
  'preview.actionCloseToSave': 'Đóng để lưu RAM',
  'preview.actionRestoreMissing': 'Mở tab còn thiếu',
  'preview.actionSyncNow': 'Đồng bộ ngay',
  'preview.actionSynced': 'Đã đồng bộ',
  'preview.popupBound': 'Phiên đang gắn',
  'preview.popupFoot': 'v0.4.0 · bản xem trước mẫu',
  'preview.popupNote': 'Mọi thao tác ở đây cập nhật trực tiếp Manager và RAM Console.',
  'preview.consoleTitle': 'Bảng theo dõi RAM',
  'preview.consoleSubtitle': 'Ước tính bộ nhớ giải phóng từ các tab đã đóng và tạm ngủ.',
  'preview.consoleTotal': 'Tổng tiết kiệm',
  'preview.consoleToday': 'Hôm nay',
  'preview.consoleOpenNow': 'Đang mở',
  'preview.consoleChartLabel': 'RAM tiết kiệm 7 ngày qua (MB)',
  'preview.consoleLegendClosed': 'Đã đóng',
  'preview.consoleLegendSuspended': 'Tạm ngủ',
  'preview.consoleTopDomains': 'Tên miền tốn nhất',
  'preview.toastClosed': 'Đã đóng {count} tab — giảm ~{mb} MB',
  'preview.toastRestored': 'Đã mở lại {count} tab còn thiếu',
  'preview.toastSynced': 'Đã lưu ảnh chụp phiên trong bản xem trước',
  'preview.toastLoaded': 'Đã nạp "{name}" vào cửa sổ này',
  'preview.toastNothingClose': 'Không còn tab nào đang mở trong phiên này',
  'preview.toastNothingRestore': 'Mọi tab trong phiên này đều đang mở',
  'preview.undo': 'Hoàn tác',
  'preview.dismiss': 'Đóng',

  // Capabilities
  'cap.sectionLabel': 'Tính năng chính',
  'cap.heading': 'Dành cho người dùng tab như trạng thái công việc thật.',
  'cap.01.title': 'Cửa sổ = Không gian làm việc',
  'cap.01.body':
    'Mỗi phiên gắn vào một cửa sổ. Khi chuyển phiên, Tabulk lưu cửa sổ cũ trước khi đóng nên không lẫn tab và không mất vị trí đang làm dở.',
  'cap.02.title': 'Tách nhóm AI & Tìm kiếm lai',
  'cap.02.body':
    'Embedding tự host giúp tách nhóm lớn thành chủ đề rõ ràng và tìm kiếm xuyên phiên kèm bộ lọc thời gian — tự động lùi về tìm từ khóa khi mất kết nối AI.',
  'cap.03.title': 'Cho tab ngủ & Thống kê RAM',
  'cap.03.body':
    'Tab nền chờ commit xong URL rồi mới discard để không mất tiêu đề. Đóng lưu RAM, dọn trùng và tạm ngủ đều ghi nhận MB ước tính theo từng tên miền.',
  'cap.04.title': 'Hoàn tác & Làm lại đầy đủ',
  'cap.04.body':
    'Mọi thao tác phá hủy đều hoàn tác được từ thông báo góc màn hình hoặc bảng lịch sử, bao gồm cả xóa tab/nhóm/phiên, tách nhóm và thao tác trên Chrome.',
  'cap.05.title': 'Tích hợp nhóm tab Chrome',
  'cap.05.body':
    'Ghi lại tên và màu nhóm tab khi chụp và dựng lại đúng khi khôi phục, kèm chế độ mở phẳng, sắp xếp cửa sổ và gom tab cũ vào nhóm Archived.',
  'cap.06.title': 'Song ngữ & Tự lưu trữ',
  'cap.06.body':
    'Chuyển trực tiếp giữa tiếng Việt và tiếng Anh không cần tải lại. Đăng nhập máy chủ Cloud miễn phí để đồng bộ nhiều máy, chọn chế độ cục bộ offline kèm Xuất/Nhập JSON, hoặc tự host backend NestJS + Postgres riêng.',

  // Install Guide
  'install.sectionLabel': 'Cài đặt',
  'install.heading': 'Không cần qua Store. Cài thủ công chưa tới 1 phút.',
  'install.tabManual': 'Cài tay Chrome / Edge (.zip)',
  'install.tabSelfHost': 'Tự chạy Backend',
  'install.step1Title': 'Tải và giải nén bản build',
  'install.step1Body':
    'Tải file nén mới nhất từ mục GitHub Releases và giải nén ra một thư mục cố định trên máy.',
  'install.step1Link': 'Mở GitHub Releases',
  'install.step2Title': 'Bật Developer mode',
  'install.step2Body':
    'Mở chrome://extensions (hoặc edge://extensions trên Microsoft Edge) rồi bật công tắc Developer mode ở góc trên bên phải.',
  'install.step3Title': 'Kéo thả thư mục vào trang',
  'install.step3Body':
    'Kéo thả thư mục vừa giải nén thẳng vào trang Extensions — hoặc bấm Load unpacked và chọn thư mục có file manifest.json.',
  'install.step4Title': 'Ghim lên thanh công cụ & mở',
  'install.step4Body':
    'Bấm nút mảnh ghép ở góc trên phải Chrome, ghim Tabulk lên thanh công cụ rồi bấm icon vàng để lưu hoặc mở lại cửa sổ.',
  'install.demoLabel': 'Minh họa từng bước',
  'install.demoPause': 'Tạm dừng',
  'install.demoPlay': 'Chạy lại',
  'install.demoStep1Caption': 'Tải tabulk-v0.4.0.zip từ Releases, sau đó giải nén thành thư mục thường',
  'install.demoStep2Caption': 'Gõ chrome://extensions vào thanh địa chỉ rồi bật Developer mode ở góc trên phải',
  'install.demoStep3Caption': 'Kéo thư mục vừa giải nén thả vào Chrome (hoặc bấm Load unpacked) — Tabulk được cài ngay lập tức',
  'install.demoStep4Caption': 'Bấm nút mảnh ghép, ghim Tabulk lên thanh công cụ Chrome rồi bấm vào icon để mở popup',
  'install.demoExtractAction': 'Giải nén tất cả…',
  'install.demoExtractWarn': 'Giải nén trước — không kéo file .zip',
  'install.demoSearchExt': 'Tìm tiện ích',
  'install.demoDropInstall': 'Thả để cài đặt',
  'install.demoExtMenuTitle': 'Tiện ích',
  'install.demoPopupReady': 'Cửa sổ sẵn sàng',
  'install.demoExplorerTitle': 'Tải xuống',
  'install.demoDevMode': 'Developer mode',
  'install.demoLoadUnpacked': 'Load unpacked',
  'install.demoInstalled': 'Đang bật · v0.4.0',
  'install.noteTitle': 'Lưu ý minh bạch',
  'install.noteBody':
    'Chrome có thể thỉnh thoảng hiện thông báo nhắc về extension cài ở Developer mode; bạn chỉ cần bỏ qua để tiếp tục dùng. Mặc định Tabulk kết nối sẵn máy chủ miễn phí (lần mở đầu sau khi ngủ sẽ tự thức trong ~30–60s) — hoặc bấm "Dùng cục bộ" để chạy offline 100%.',
  'install.selfHostIntro':
    'Khởi chạy Postgres (pgvector), Redis, API NestJS và dịch vụ AI FastAPI bằng Docker Compose. Sau đó trỏ cài đặt extension về http://localhost:3000.',
  'install.copy': 'Sao chép',
  'install.copied': 'Đã chép',
  'install.copyAria': 'Sao chép lệnh vào khay nhớ tạm',
  'install.readmeLink': 'Xem hướng dẫn đầy đủ trên GitHub',

  // Footer
  'footer.tagline': 'Tabulk — Trình quản lý phiên tab theo cửa sổ',
  'footer.license': 'Giấy phép MIT',
  'footer.repo': 'GitHub',
  'footer.releases': 'Releases',
  'footer.issues': 'Issues',
  'footer.privacy': 'Chính sách bảo mật (cập nhật khi lên Store)',
};

export function translate(
  lang: Lang,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  const dict = lang === 'vi' ? vi : en;
  const template: string = dict[key] ?? en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}
