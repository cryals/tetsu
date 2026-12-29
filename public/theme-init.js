const dark = matchMedia("(prefers-color-scheme: dark)");
function syncMode() {
  document.documentElement.dataset.swkMode = dark.matches ? "dark" : "light";
}
dark.addEventListener("change", syncMode);
syncMode();
