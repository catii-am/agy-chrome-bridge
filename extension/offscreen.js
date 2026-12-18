setInterval(() => {
  try {
    chrome.runtime.sendMessage({ type: 'agy-keepalive', ts: Date.now() }, () => {
      // Ignore lastError when SW is restarting
      void chrome.runtime.lastError;
    });
  } catch {
    // Ignore
  }
}, 20000);
