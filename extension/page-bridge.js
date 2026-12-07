(function () {
  if (window.__TW_MCP_BRIDGE_INSTALLED__) return;
  window.__TW_MCP_BRIDGE_INSTALLED__ = true;

  function getVM() {
    return window.vm || window.Scratch?.vm || window.TurboWarp?.vm ||
      document.querySelector("iframe")?.contentWindow?.vm || null;
  }
  function findTarget(vm, name) {
    return vm?.runtime?.targets?.find(t => t.isStage ? name === "Stage" : t.sprite?.name === name);
  }
  function reply(id, payload) {
    window.postMessage({ type: "TW_MCP_RESULT", id, payload }, "*");
  }
  async function execute(action, args) {
    const vm = getVM();
    if (action === "status") return { connected: !!vm, url: location.href, title: document.title };
    if (!vm) throw new Error("Не найден TurboWarp VM. Убедитесь, что открыт редактор проекта.");
    if (action === "list_sprites") return vm.runtime.targets
      .filter(t => !t.isStage)
      .map(t => ({ name: t.sprite?.name || "?", x: t.x, y: t.y, size: t.size, visible: t.visible }));
    if (action === "move_sprite" || action === "set_size") {
      const target = findTarget(vm, args.name);
      if (!target) throw new Error("Спрайт не найден: " + args.name);
      if (action === "move_sprite") { target.setXY(args.x, args.y); }
      else { target.setSize(args.size); }
      vm.runtime.requestRedraw();
      return { ok: true, name: args.name, x: target.x, y: target.y, size: target.size };
    }
    if (action === "create_variable") {
      const stage = vm.runtime.getTargetForStage();
      if (!stage) throw new Error("Stage target not found");
      const id = "tw_mcp_" + Math.random().toString(36).slice(2, 10);
      stage.createVariable(id, args.name, args.isCloud === true);
      return { ok: true, id, name: args.name };
    }
    if (action === "create_block") {
      const target = findTarget(vm, args.target || "Stage");
      if (!target) throw new Error("Target not found: " + args.target);
      const blocks = target.blocks;
      if (!blocks || typeof blocks.createBlock !== "function") {
        throw new Error("This TurboWarp version does not expose the expected VM blocks API.");
      }
      const id = "tw_mcp_block_" + Math.random().toString(36).slice(2, 10);
      blocks.createBlock({
        id, opcode: args.opcode, next: null, parent: null,
        inputs: args.inputs || {}, fields: args.fields || {},
        shadow: false, topLevel: true, x: args.x ?? 80, y: args.y ?? 80
      });
      if (typeof vm.emitWorkspaceUpdate === "function") vm.emitWorkspaceUpdate();
      return { ok: true, id, opcode: args.opcode, note: "VM block model added; visual workspace rendering depends on TurboWarp version." };
    }
    throw new Error("Unsupported action: " + action);
  }

  window.addEventListener("message", async event => {
    if (event.source !== window || event.data?.type !== "TW_MCP_COMMAND") return;
    const { id, action, args } = event.data;
    try { reply(id, { result: await execute(action, args || {}) }); }
    catch (error) { reply(id, { error: error?.message || String(error) }); }
  });
})();
