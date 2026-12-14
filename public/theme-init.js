// Runs before the document renders so a stored theme can override the system default.
(() => {
  let saved;
  try {
    saved = localStorage.getItem('intab.theme');
  } catch {
    // Storage can be unavailable. Fall back to the system theme.
  }

  const dark = saved
    ? saved === 'dark'
    : Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
