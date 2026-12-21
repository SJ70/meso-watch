// Plain (non-module) script loaded first in <head>: when running inside the
// Tauri overlay app, exposes window.desktopAPI - the only bridge the rest of
// the app uses to tell the desktop build apart from the web version and to
// reach native features. In a browser this does nothing and desktopAPI stays
// undefined.
(function () {
  const tauri = window.__TAURI__;
  if (!tauri) return;

  const { invoke } = tauri.core;
  const currentWindow = tauri.window.getCurrentWindow();

  window.desktopAPI = {
    // Fired by the native raw-input capture when a timer's restart shortcut
    // is pressed anywhere - including while the game has focus.
    onGlobalRestart: (callback) => tauri.event.listen("global-restart", (event) => callback(event.payload)),
    setGlobalShortcuts: (shortcuts) => invoke("set_global_shortcuts", { shortcuts }),
    minimizeWindow: () => currentWindow.minimize(),
    closeWindow: () => currentWindow.close(),
    resizeWindow: (width, height) => invoke("resize_window", { width, height }),
    // Sounds play from the app's own process rather than WebView2's, so the
    // volume mixer lists them under the app's name and icon (see audio.rs).
    // samples: a Float32Array, interleaved by channel. A new sound on a
    // channel cuts off the one before it.
    playSound: (channel, samples, channels, sampleRate) =>
      invoke("play_sound", new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), {
        headers: { "x-channel": channel, "x-channels": String(channels), "x-sample-rate": String(sampleRate) },
      }),
    stopSound: (channel) => invoke("stop_sound", { channel }),
    // Native file picker for uploads (kind: "audio" or "image"), standing in
    // for <input type="file">, whose picker never opens in the elevated
    // release build (a WebView2 limitation). Resolves a File, or null when
    // cancelled; rejects with an Error whose message is "too-large" (over
    // maxBytes) or "read-failed".
    pickFile: async (kind, maxBytes) => {
      let buffer;
      try {
        buffer = await invoke("pick_upload_file", { kind, maxBytes });
      } catch (error) {
        throw new Error(error === "too-large" ? "too-large" : "read-failed");
      }
      if (!buffer || buffer.byteLength === 0) return null;
      // Layout (see pick_upload_file in main.rs): [name length: u32 LE][name][contents].
      const nameLength = new DataView(buffer).getUint32(0, true);
      const name = new TextDecoder().decode(new Uint8Array(buffer, 4, nameLength));
      const contents = buffer.slice(4 + nameLength);
      return new File([contents], name, { type: mimeTypeFromName(name) });
    },
  };

  // The picked file's type, guessed from its extension as a browser would,
  // so a stored image blob keeps a proper MIME type.
  function mimeTypeFromName(name) {
    const extension = name.split(".").pop().toLowerCase();
    return {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
      bmp: "image/bmp", avif: "image/avif", ico: "image/x-icon",
      mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", m4a: "audio/mp4",
      aac: "audio/aac", flac: "audio/flac", opus: "audio/opus", webm: "audio/webm",
    }[extension] ?? "";
  }

  // External links open in the default browser, never inside the overlay.
  const openExternal = (url) => tauri.opener.openUrl(url);
  window.open = (url) => {
    if (url) openExternal(String(url));
    return null;
  };
  document.addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (!link || !/^https?:/i.test(link.href)) return;
    event.preventDefault();
    openExternal(link.href);
  });

  // Frameless window: dragging any empty area moves it. Interactive regions
  // are excluded - the same split desktop.css used to express with
  // -webkit-app-region drag/no-drag in the Electron build.
  const NO_DRAG = ".resize-handle, .header-actions, .global-controls, .timer-card, .settings-modal, dialog, button, input, select, textarea, a, label";
  document.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || event.target.closest?.(NO_DRAG)) return;
    event.preventDefault();
    currentWindow.startDragging();
  });
})();
