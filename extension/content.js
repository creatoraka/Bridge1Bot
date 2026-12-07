const script = document.createElement("script");
script.src = chrome.runtime.getURL("page-bridge.js");
script.onload = () => script.remove();
(document.head || document.documentElement).appendChild(script);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "command") return;
  const id = message.id;
  const listener = event => {
    if (event.source !== window || event.data?.type !== "TW_MCP_RESULT" || event.data.id !== id) return;
    window.removeEventListener("message", listener);
    sendResponse(event.data.payload);
  };
  window.addEventListener("message", listener);
  window.postMessage({ type: "TW_MCP_COMMAND", id, action: message.action, args: message.args || {} }, "*");
  setTimeout(() => {
    window.removeEventListener("message", listener);
    sendResponse({ error: "TurboWarp page bridge timeout" });
  }, 14000);
  return true;
});
