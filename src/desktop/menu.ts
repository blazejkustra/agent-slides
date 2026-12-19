import { Menu, shell, type MenuItemConstructorOptions } from "electron";
import { BRAND, NAME } from "../brand.ts";

export function installMenu(home: string) {
  const template: MenuItemConstructorOptions[] = [
    { role: "appMenu" },
    {
      label: "File",
      submenu: [{ label: "Show Decks Folder in Finder", click: () => shell.openPath(home) }, { type: "separator" }, { role: "close" }],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        { label: `${NAME} Help`, click: () => shell.openExternal(`${BRAND.repo}#readme`) },
        { label: "Report an Issue", click: () => shell.openExternal(`${BRAND.repo}/issues`) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
