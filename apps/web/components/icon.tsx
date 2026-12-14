const paths = {
  refresh: 'M20 5v6h-6M20 11a8 8 0 1 0-1 6',
  copy: 'M9 9h12v12H9zM15 5V3H3v12h2',
  key: 'M14 4a5 5 0 1 1-1 8L4 21H2v-5l8-8a5 5 0 0 1 4-4Z',
  settings:
    'M3 7h5m4 0h9M3 17h10m4 0h4M8 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  exit: 'M10 3H4v18h6M9 12h12m-5-5 5 5-5 5',
  dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  events: 'M3 10a9 9 0 1 1 1 7 M3 4v6h6 M12 7v5l4 2',
  ambiguities:
    'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M9 9a3 3 0 1 1 4 3l-1 1v1m0 3v.1',
  reports: 'M3 3v18h18M8 16v-5m5 5V4m5 12V8',
  groups:
    'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M2 21a8 7 0 0 1 16 0M17 5a4 4 0 0 1 0 7m1 3q4 1 4 6',
  packages: 'M3 7l9-5 9 5-9 5zM3 7v10l9 5 9-5V7M12 12v10',
  telegram: 'M2 11l20-9-5 20-6-6-4 3v-6L2 11M7 13l9-6-5 9',
  webhook: 'M2 12h5l3-9 4 18 3-9h5',
  initialization: 'M3 7l9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  security: 'M12 2l9 4v6q-1 6-9 10-8-4-9-10V6zM8 12l3 3 5-6',
  money: 'M3 7h17v13H3zM3 7l14-4v4M20 12h-6v4h6',
  volume:
    'M3 6a9 4 0 1 0 18 0 9 4 0 1 0-18 0v12a9 4 0 0 0 18 0V6M3 12a9 4 0 0 0 18 0',
  error: 'M12 3 2 21h20ZM12 10v4m0 3v.2',
  menu: 'M3 5h18M3 12h18M3 19h18',
  calendar: 'M3 5h18v16H3zM3 10h18M8 2v6m8-6v6',
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
