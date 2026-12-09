export const TAB_PATHS: Record<string, string> = {
  Overview: '/',
  Students: '/students',
  Staff: '/staff',
  Academics: '/academics',
  Attendance: '/attendance',
  Timetable: '/timetable',
  Examinations: '/examinations',
  Homework: '/homework',
  Fees: '/fees',
  Accounting: '/accounting',
  Library: '/library',
  Transport: '/transport',
  Hostel: '/hostel',
  Messages: '/messages',
  Reports: '/reports',
  Website: '/website',
  'Import & export': '/import-export',
  Settings: '/settings',
  Help: '/help',
};

const PATH_TO_TAB: Record<string, string> = {
  '/overview': 'Overview',
  ...Object.fromEntries(Object.entries(TAB_PATHS).map(([tab, path]) => [path, tab])),
};

export function tabToPath(tab: string): string {
  return TAB_PATHS[tab] ?? '/';
}

export function pathToTab(pathname: string): string {
  const normalized = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  return PATH_TO_TAB[normalized] ?? 'Overview';
}

export type PublicPage = 'landing' | 'login' | 'register' | 'guide' | 'faq';

export function pathToPublicPage(pathname: string): PublicPage {
  const normalized = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (normalized === '/' || normalized === '/pricing' || normalized === '/features') return 'landing';
  if (normalized === '/register') return 'register';
  if (normalized === '/guide') return 'guide';
  if (normalized === '/faq') return 'faq';
  return 'login';
}

export function publicPageToPath(page: PublicPage): string {
  if (page === 'landing') return '/';
  return `/${page}`;
}
