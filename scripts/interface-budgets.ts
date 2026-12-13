// Uncompressed bytes. The Home cap includes stylesheets and fonts so moving
// bytes out of scripts alone cannot disguise a heavier first screen.
export const interfaceBudgets = {
  homeScripts: 220_000,
  homeScriptsStylesFonts: 390_000,
  allGuiScripts: 752_000,
  allGuiStyles: 104_000,
} as const;
