const s = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const icons = {
  today: s('<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4M8.5 14.5l2.3 2.3 4.7-4.6"/>'),
  camera: s('<path d="M4 8h3.2l1.6-2.5h6.4L16.800 8H20a1.500 1.500 0 0 1 1.500 1.500V18A1.500 1.500 0 0 1 20 19.500H4A1.500 1.500 0 0 1 2.500 18V9.500A1.500 1.500 0 0 1 4 8z"/><circle cx="12" cy="13.300" r="3.700"/>'),
  time: s('<path d="M6 3v18"/><circle cx="6" cy="7" r="2" fill="currentColor"/><circle cx="6" cy="16" r="2" fill="currentColor"/><path d="M11.500 7H20M11.500 16H20"/>'),
  more: s('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  left: s('<path d="M14.500 5.500 8 12l6.500 6.500"/>'),
  right: s('<path d="M9.500 5.500 16 12l-6.500 6.500"/>'),
  backup: s('<path d="M7 18.500a4.500 4.500 0 0 1-.6-8.960 6 6 0 0 1 11.500 1.200A3.900 3.900 0 0 1 17.500 18.500"/><path d="M12 20.500v-8M9 15l3-3 3 3"/>'),
  gear: s('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.200"/><circle cx="9" cy="17" r="2.200"/>'),
  phone: s('<path d="M5 4h3.500l1.700 4.300-2.100 1.600a12 12 0 0 0 6 6l1.600-2.100L20 15.500V19a1.500 1.500 0 0 1-1.600 1.500C10.600 20 4 13.400 3.500 5.600A1.500 1.500 0 0 1 5 4z"/>'),
  mic: s('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3"/>'),
  images: s('<rect x="3" y="6.500" width="14" height="14" rx="2.500"/><path d="M7 3.500h11A2.500 2.500 0 0 1 20.500 6v11M3.500 17l4-4 3.500 3.500 2-2 3.500 3.500"/>'),
  warn: s('<path d="M12 4 2.800 19.500h18.400zM12 10v4.500M12 17.200v.1"/>'),
  bell: s('<path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15zM10 20.500h4"/>'),
  clock: s('<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>'),
  people: s('<circle cx="9" cy="8" r="3.500"/><path d="M2.800 19.500a6.200 6.200 0 0 1 12.400 0M15.500 4.900a3.500 3.500 0 0 1 0 6.200M17.500 14a6.200 6.200 0 0 1 3.700 5.500"/>'),
  grid: s('<rect x="4" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="4" width="6.500" height="6.500" rx="1.500"/><rect x="4" y="13.500" width="6.500" height="6.500" rx="1.500"/><rect x="13.500" y="13.500" width="6.500" height="6.500" rx="1.500"/>'),
  star: s('<path d="m12 3.600 2.600 5.300 5.800.800-4.200 4.100 1 5.800-5.200-2.700-5.200 2.700 1-5.800-4.200-4.100 5.800-.800z"/>'),
  home: s('<path d="M3.500 11.500 12 4l8.500 7.500M6 9.500V20h12V9.500M10 20v-5.500h4V20"/>'),
  plus: s('<path d="M12 5v14M5 12h14"/>')
};
