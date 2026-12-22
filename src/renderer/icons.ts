const PATHS = {
  sessions: 'M4 6h16M4 12h16M4 18h10',
  orchestra: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM5 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM19 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 9v7M10 8.500l-4 7.500M14 8.500l4 7.500',
  inbox: 'M6 17v-6a6 6 0 0 1 12 0v6l2 2H4zM10 22h4',
  tower: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  changes: 'M7 4v8M3 8h8M13 17h8M5 20 19 4',
  dayStrip: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  activity: 'M4 20V11M9.3 20V5M14.6 20v-6M20 20V8',
  mini: 'M4 5h16v14H4zM12 12h6v5h-6z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6',
  grip: 'M9 6v.01M9 12v.01M9 18v.01M15 6v.01M15 12v.01M15 18v.01',
  shown: 'M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  hidden: 'M4 4l16 16M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z',
};
export type IconName = keyof typeof PATHS;

const SVG = 'http://www.w3.org/2000/svg';

export function icon(name: IconName, size = 18): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  const attributes = { viewBox: '0 0 24 24', width: size, height: size, class: 'icon', 'aria-hidden': 'true' };
  for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, String(value));
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}
