import OBR from "./obr-sdk.js";

/** Follow Owlbear's light/dark theme in our popovers. */
export function followTheme() {
  const apply = (t) => {
    const root = document.documentElement;
    root.classList.toggle("light", t.mode === "LIGHT");
    root.style.setProperty("--primary", t.primary.main);
    root.style.setProperty("--paper", t.background.paper);
    root.style.setProperty("--text", t.text.primary);
    root.style.setProperty("--muted", t.text.secondary);
  };
  OBR.theme.getTheme().then(apply).catch(() => {});
  OBR.theme.onChange(apply);
}
