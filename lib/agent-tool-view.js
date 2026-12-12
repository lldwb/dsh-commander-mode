/**
 * 「按 Agent 可见」的工具层 —— `ctx.tools.register(def, { when })` 的替代实现。
 *
 * ## 为什么需要它（0.3.0 运行时事实）
 *
 * DSH 0.3.0-rc.1 的 `tool-registry-roots` 升级指南移除了工具级门控：
 * `register(tool, { when })`、`resolve()`、`executable()`、`definitions()`、`schemas()`、
 * `ToolActivationContext`、`ToolActivationError`、`TOOL_ACTIVATION_FAILED` 全部删除。
 *
 * 新模型是「提供方为每个 Agent 增量提供工具」：把一组工具放进一个
 * `AgentToolRegistry`（`@deepseek-ai/dsh-tools/pipeline`），用 `ctx.tools.include(registry)`
 * 挂成一层，再在事件上 `registry.set(agent, names)` 指定该 Agent 能看到哪些。
 *
 * 第三方插件解析不到 `@deepseek-ai/*`（profile 的模块解析表是 app.asar 启动快照），
 * 好在 `ctx.tools.include()` 只要求 `Pick<ToolRegistry, 'get' | 'getAll'>`，所以这里用
 * 鸭子类型实现同样语义。
 *
 * ## 与官方 `AgentToolRegistry` 的差别（有意）
 *
 * 官方在 `set(agent, names)` 时把可见集**固化**进 WeakMap，之后要再调 `set()` 改。
 * 本模块把判据做成**查询时求值**（`visible(agent)`）：`getAll(scope)` 每次被问就重算。
 * 理由是这里的判据是「该会话是不是本进程派发的工作流节点」，它在 agent 创建之后才可能变
 * （工作流引擎先建会话、再把它登记成节点），固化成快照就要在每条可能改变它的路径上记得
 * `set()`，漏一条就是永久的工具不可见。查询时求值天然没有这个失效窗口。
 *
 * 两个语义约束必须同时满足：
 *
 * 1. **无 scope（`scope === undefined`）时列出全部**：`include()` 的冲突检查与
 *    `tools.restrict()` 的 `allow` 白名单都用**无作用域条目**做预登记，隐藏它们会让
 *    「先允许再出现」的用法失效（官方 `AgentToolRegistry` 同样如此）。
 * 2. **有 scope 时按判据过滤**，判据抛错按「不可见」处理（fail-closed）：这里只控制
 *    「一个专用工具是否出现」，误隐一次不影响别的能力。
 *
 * @module dsh-commander-mode/lib/agent-tool-view
 */

/**
 * 造一个按 Agent 可见的工具层。
 *
 * @param {object} options - 依赖。
 * @param {ReadonlyArray<{ name: string }>} options.tools - 工具定义（`defineTool` 的产物）。
 * @param {(agent: object, tool: { name: string }) => boolean} options.visible -
 *   该 agent 是否应看到**这个工具**。每个工具的判据可以不同（调用方按 `tool.name` 分派）。
 * @returns {{
 *   view: { get(name: string, scope?: object): object | undefined, getAll(scope?: object): object[] },
 *   names: () => string[],
 * }} `view` 交给 `ctx.tools.include()`。
 */
export function createAgentToolView({ tools, visible }) {
  const list = Array.isArray(tools) ? tools.filter((tool) => tool !== null && typeof tool === 'object') : [];
  const byName = new Map(list.map((tool) => [tool.name, tool]));
  const allNames = list.map((tool) => tool.name);

  /**
   * 该 scope 是否能看到某个工具。
   *
   * 没有 scope（目录 / 预登记视图）→ 全部列出；有 scope → 问判据。
   * 判据缺失或抛错 → 不可见（fail-closed：只影响这一个专用工具）。
   */
  const admits = (scope, tool) => {
    if (scope === undefined) return true;
    if (typeof visible !== 'function') return false;
    try {
      return visible(scope, tool) === true;
    } catch {
      return false;
    }
  };

  return {
    view: {
      get(name, scope) {
        const tool = byName.get(name);
        if (tool === undefined) return undefined;
        return admits(scope, tool) ? tool : undefined;
      },
      getAll(scope) {
        return list.filter((tool) => admits(scope, tool));
      },
    },
    names: () => allNames.slice(),
  };
}
