/* Site appearance preferences. Loaded in the head before the first paint. */
'use strict';

(function () {
  const palettes = new Map([
    ['violet', 'Violet'],
    ['steel-blue', 'Steel Blue'],
    ['deep-teal', 'Deep Teal'],
    ['forest-green', 'Forest Green'],
    ['burnt-amber', 'Burnt Amber'],
    ['rosewood', 'Rosewood'],
  ]);
  const paletteKey = 'tbc-palette';
  const themeKey = 'tbc-theme';
  const root = document.documentElement;
  const supportsPicker = typeof HTMLDialogElement !== 'undefined' &&
    typeof HTMLDialogElement.prototype.showModal === 'function';

  function readPreference(key) {
    for (const name of ['localStorage', 'sessionStorage']) {
      try {
        const value = window[name].getItem(key);
        if (value !== null) return value;
      } catch { /* Storage may be disabled. */ }
    }
    return null;
  }

  function savePreference(key, value) {
    for (const name of ['localStorage', 'sessionStorage']) {
      try {
        window[name].setItem(key, value);
        return;
      } catch { /* Fall back to the current tab if possible. */ }
    }
  }

  let palette = readPreference(paletteKey);
  if (!palettes.has(palette)) palette = null;
  let theme = readPreference(themeKey);
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  root.dataset.theme = theme;
  root.dataset.palette = palette || 'violet';
  if (!palette && supportsPicker) root.dataset.palettePending = '';

  document.addEventListener('DOMContentLoaded', () => {
    const themeButton = document.getElementById('theme-btn');
    const paletteButton = document.getElementById('palette-btn');
    let picker;

    themeButton.addEventListener('click', () => {
      theme = theme === 'dark' ? 'light' : 'dark';
      root.dataset.theme = theme;
      savePreference(themeKey, theme);
    });
    if (!supportsPicker) {
      paletteButton.hidden = true;
      return;
    }

    function createPicker() {
      const dialog = document.createElement('dialog');
      dialog.className = 'palette-picker';
      dialog.id = 'palette-picker';
      dialog.setAttribute('aria-labelledby', 'palette-title');
      dialog.innerHTML =
        '<form>' +
        '<div class="palette-heading"><h2 id="palette-title" tabindex="-1" autofocus>Choose a color palette</h2>' +
        '<div class="palette-mode" role="group" aria-label="Preview appearance">' +
        '<button type="button" class="btn" data-preview-theme="light">Light</button>' +
        '<button type="button" class="btn" data-preview-theme="dark">Dark</button></div></div>' +
        '<fieldset class="palette-options" aria-label="Color palettes">' +
        [...palettes].map(([key, name]) =>
          '<label class="palette-option"><input type="radio" name="palette" value="' + key + '">' +
          '<span class="palette-sample" data-palette="' + key + '" aria-hidden="true">' +
          '<span class="palette-sample-banner"></span><span class="palette-sample-panels"><span></span><span></span></span></span>' +
          '<span class="palette-label">' + name + '</span></label>'
        ).join('') + '</fieldset>' +
        '<div class="palette-actions">' +
        '<button class="btn" type="button" id="palette-cancel">Cancel</button>' +
        '<button class="btn palette-confirm" type="submit">Use this palette</button></div></form>';
      document.body.appendChild(dialog);
      const form = dialog.querySelector('form');
      const choices = [...form.querySelectorAll('input[type="radio"]')];
      const modes = [...form.querySelectorAll('[data-preview-theme]')];
      const confirm = form.querySelector('[type="submit"]');
      const cancel = form.querySelector('#palette-cancel');

      function previewTheme(mode) {
        root.dataset.theme = mode;
        for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.previewTheme === mode));
      }

      for (const button of modes) {
        button.addEventListener('click', () => previewTheme(button.dataset.previewTheme));
      }
      form.addEventListener('change', event => {
        if (!palettes.has(event.target.value)) return;
        root.dataset.palette = event.target.value;
        confirm.disabled = false;
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        const choice = choices.find(input => input.checked);
        if (!choice) return;
        palette = choice.value;
        savePreference(paletteKey, palette);
        if (root.dataset.theme !== theme) {
          theme = root.dataset.theme;
          savePreference(themeKey, theme);
        }
        dialog.close();
      });
      cancel.addEventListener('click', () => { if (palette) dialog.close(); });
      dialog.addEventListener('cancel', event => { if (!palette) event.preventDefault(); });
      dialog.addEventListener('close', () => {
        if (!palette) {
          dialog.showModal();
          return;
        }
        root.dataset.theme = theme;
        root.dataset.palette = palette;
      });

      return () => {
        dialog.setAttribute('closedby', palette ? 'closerequest' : 'none');
        for (const input of choices) input.checked = input.value === palette;
        confirm.disabled = !palette;
        cancel.hidden = !palette;
        previewTheme(theme);
        dialog.showModal();
      };
    }

    function openPicker() {
      picker ??= createPicker();
      picker();
    }

    paletteButton.addEventListener('click', openPicker);
    if (!palette) {
      delete root.dataset.palettePending;
      openPicker();
    }
  }, {once: true});
})();
