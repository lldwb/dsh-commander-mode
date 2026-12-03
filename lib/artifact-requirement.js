/**
 * 「知识类任务」的建单前置检查（1.76.0）。
 *
 * ## 为什么需要
 *
 * 1.75.0 把「done 必须有磁盘产物证据」做成了硬门禁，但它发生在**结算时**——任务已经干完，
 * 才被要求补文件。用户要求更前置：**建单时**就要求写明产物落盘路径。
 *
 * ## 现场依据
 *
 * session-8ec2b056：272 次 done 结算里 254 次零证据；用户后来核对「鸡胫骨检出率最低 /
 * 真漏检 36 条」这些数字时，搜遍 `docs/` 找不到报告——结论只活在更早的会话里。
 * 那类任务（评估 / 核查 / 判定 / 对比 / 结论）的共同点是：**产出是知识，不是代码**，
 * 所以不像改代码那样天然留下 commit。
 *
 * ## 判据（保守，只对明确的知识类词生效）
 *
 * 标题或目标里出现 `评估|核查|判定|对比|结论|调查|盘点|复核|审计` 这类词 → 视为知识类；
 * 此时要求任务里**声明产物落盘路径**（`artifact` 参数，或 objective/acceptance 里出现的
 * 具体路径）。
 *
 * 不命中的任务一律不额外要求——纯代码类任务已有 commit 作为天然产物。
 *
 * @module dsh-commander-mode/lib/artifact-requirement
 */

/** 知识类任务的关键词（产出是结论/判断）。 */
const KNOWLEDGE_KEYWORDS = /评估|核查|判定|对比|结论|调查|盘点|复核|审计|排查|体检|评审/u;

/**
 * 规范类任务的关键词（产出是规则/要求本身，1.77.0）。
 *
 * 用户要求：「涉及规范、要求、规则之类的也需要落盘」。这类活儿的产物**就是**一份规范文档，
 * 不落盘等于没做——而且它比结论更需要持久化：规范要被后续每个会话引用。
 */
const NORM_KEYWORDS = /规范|要求|规则|约定|标准|流程|纪律|政策|章程|条款|守则|口径|制度/u;

/** 可识别的落盘路径形态：带目录分隔的文件名，或以常见文档后缀结尾。 */
const PATH_HINT = /(?:[\w\u4e00-\u9fa5.-]+\/)+[\w\u4e00-\u9fa5.-]+\.(?:md|txt|json|csv|yaml|yml|xlsx|docx|pptx|pdf)/iu;

/**
 * 这条任务是否属于「知识类」（产出是结论而非代码）。
 *
 * @param {{ title?: unknown, objective?: unknown }} input - 任务标题与目标。
 * @returns {boolean} true = 知识类。
 */
export function isKnowledgeTask({ title, objective } = {}) {
  const text = `${typeof title === 'string' ? title : ''} ${typeof objective === 'string' ? objective : ''}`;
  return KNOWLEDGE_KEYWORDS.test(text) || NORM_KEYWORDS.test(text);
}

/**
 * 任务里是否声明了产物落盘路径。
 *
 * 接受三种写法：
 * 1. 显式 `artifact` 参数（推荐）；
 * 2. objective 里出现的具体文件路径（如 `docs/xxx/结论.md`）；
 * 3. acceptance 里的具体文件路径。
 *
 * @param {{ artifact?: unknown, objective?: unknown, acceptance?: unknown }} input - 任务书字段。
 * @returns {string} 声明的路径；没声明返回空串。
 */
export function declaredArtifactPath({ artifact, objective, acceptance } = {}) {
  if (typeof artifact === 'string' && artifact.trim() !== '') return artifact.trim();
  const texts = [objective, ...(Array.isArray(acceptance) ? acceptance : [])]
    .filter((value) => typeof value === 'string');
  for (const text of texts) {
    const match = PATH_HINT.exec(text);
    if (match !== null) return match[0];
  }
  return '';
}

/**
 * 检查知识类任务是否缺少落盘路径；缺了就返回可执行错误文案。
 *
 * @param {{ title?: unknown, objective?: unknown, acceptance?: unknown, artifact?: unknown }} input - 任务书。
 * @returns {string} 错误文案；不需要要求或已声明时返回空串。
 */
export function artifactRequirementError(input = {}) {
  if (!isKnowledgeTask(input)) return '';
  const declared = declaredArtifactPath(input);
  if (declared !== '') return '';
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  return `这条任务是**知识类**（标题/目标里有「评估/核查/判定/对比/结论…」这类词：`
    + `${title === '' ? '（无标题）' : title.slice(0, 40)}），建单时必须写明**产物落盘路径**。\n`
    + '理由（真实代价）：上个会话 272 次结算里 254 次零证据，用户后来核对关键数字时搜遍 docs/ '
    + '找不到报告，只能判定「无法证实」，等于从零重做。\n'
    + '补法（任选一种）：\n'
    + '  artifact: "docs/<主题>/结论.md"\n'
    + '  或在 objective/acceptance 里写出具体文件路径，例如 '
    + '"交付 docs/<主题>/结论.md：结论一句话 + 关键数字（带来源）+ 证据路径"\n'
    + '写进覆盖要求：结论 + 关键数字 + 证据来源，这样会话没了别人也能接着用。';
}

/**
 * 提炼「覆盖要求」提示（写进任务书建议，不阻断）。
 *
 * @returns {string} 一句话提示。
 */
export function artifactCoverageHint() {
  return '知识类任务的产物文件建议固定三段：① 结论一句话；② 关键数字与来源；③ 证据路径（原始日志/截图/命令）。';
}
