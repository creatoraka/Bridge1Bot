importScripts("config.js");
let socket;
let retryMs = 1000;
function connect() {
  try {
    socket = new WebSocket(globalThis.TW_BRIDGE_CONFIG.wsUrl, []);
    socket.onopen = () => {
      retryMs = 1000;
      // Auth is sent as the first application message because browser WebSocket
      // does not allow custom Authorization headers. Server accepts this handshake.
      socket.send(JSON.stringify({ type: "auth", token: globalThis.TW_BRIDGE_CONFIG.bridgeToken }));
    };
    socket.onmessage = event => {
      // Commands are forwarded to the content script in the active TurboWarp tab.
      chrome.tabs.query({ url: ["https://turbowarp.org/*", "https://*.turbowarp.org/*"] }, tabs => {
        const tab = tabs.find(t => t.active) || tabs[0];
        if (!tab?.id) return;
        let msg; try { msg = JSON.parse(event.data); } catch { return; }
        chrome.tabs.sendMessage(tab.id, msg, response => {
          const err = chrome.runtime.lastError;
          if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({
            type: "result", id: msg.id,
            ...(err ? { error: err.message } : response?.error ? { error: response.error } : { result: response?.result })
          }));
        });
      });
    };
    socket.onclose = () => { setTimeout(connect, retryMs); retryMs = Math.min(retryMs * 2, 15000); };
    socket.onerror = () => socket.close();
  } catch { setTimeout(connect, retryMs); }
}
connect();
