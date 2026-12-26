// Light unless this device chose dark. Runs before the first paint, so it is not a module.
// Only this one choice is stored; work status never is.
const THEME = "nexus-theme";
function applyTheme(name) {
  document.documentElement.dataset.theme = name;
  document.querySelector('meta[name="theme-color"]').content = name === "dark" ? "#000000" : "#f5f5f7";
}
function savedTheme() {
  try { return localStorage.getItem(THEME) === "dark" ? "dark" : "light"; } catch { return "light"; }
}
window.nexusTheme = {
  get: () => document.documentElement.dataset.theme,
  set(name) {
    applyTheme(name);
    try { localStorage.setItem(THEME, name); } catch { /* storage is off: the choice lasts until the app closes */ }
  },
};
applyTheme(savedTheme());
