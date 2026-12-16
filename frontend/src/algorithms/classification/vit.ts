import type { Stage } from '../../core/schema/pipeline'
import { DEEP_MODEL_SPECS, preprocessingPort } from '../../operations/backend/classification'
import {
  buildDeepModelAlgorithm,
  gradCamClassifyDescription,
  stageFromMicroSpecs,
  type MicroNodeSpec,
} from './shared'

const vitSpec = DEEP_MODEL_SPECS.find(spec => spec.id === 'vit_b_16')!

const patchEmbedNode: MicroNodeSpec = {
  opId: 'vit-patch-embed', dataId: 'vit-patch-embed-feat', dataLabel: 'Patch Embedding (14×14 图块 · 768 维)',
  opLabel: '16×16 图块投影', operationId: 'deep-micro-from-preprocess', detailKey: 'conv_proj',
  shape: [768, 14, 14], dataRole: 'conv', opRole: 'conv',
  inputs: [{ dataId: preprocessingPort.id, portId: preprocessingPort.id }],
  description: '用步幅和核大小均为 16 的卷积投影图像，得到 14×14 个图块，每块 768 维。此时尚未加入位置编码和 CLS。',
  codeLabel: '图块卷积投影',
  codeSource: `conv_proj = nn.Conv2d(3, 768, kernel_size=16, stride=16)
patch_grid = conv_proj(x)  # (1, 768, 14, 14)`,
}

const tokens: MicroNodeSpec = {
  opId: 'vit-tokens', dataId: 'vit-tokens-feat', dataLabel: '编码器输入序列',
  opLabel: 'CLS 与位置编码', operationId: 'deep-micro-unary', detailKey: 'tokens',
  shape: [768, 14, 14], dataRole: 'merge', opRole: 'op',
  inputs: [{ dataId: patchEmbedNode.dataId, portId: 'in' }],
  description: '展平 196 个图块，拼入分类标记并加上位置编码，形成 (1, 197, 768) 序列。第一块的主路和捷径共享该输入。空间预览只显示 196 个图块。',
  formula: { label: '初始序列', latex: 'z_0 = [x_{\\mathrm{cls}};x_p] + E_{\\mathrm{pos}}' },
  codeLabel: '分类标记与位置编码',
  codeSource: `patches = patch_grid.flatten(2).transpose(1, 2)
cls_token = class_token.expand(patches.size(0), -1, -1)
z_in = torch.cat([cls_token, patches], dim=1) + pos_embedding`,
}

function buildEncoderBlock(layerNumber: number, upstreamDataId: string, upstreamDetailKey: string): { specs: MicroNodeSpec[]; stage: Stage } {
  const tag = `vit-enc${layerNumber}`
  const dKey = `enc${layerNumber}`
  const name = `Encoder ${layerNumber}`
  const defaultCollapsed = layerNumber !== 1 && layerNumber !== 12
  const shape = '(1, 197, 768)'

  const ln1: MicroNodeSpec = {
    opId: `${tag}-ln1`, dataId: `${tag}-ln1-feat`, dataLabel: `${name} LN1 (197×768)`,
    opLabel: `${name} · LayerNorm1`, operationId: 'deep-micro-unary', detailKey: `${dKey}_ln1`,
    shape: [768, 14, 14], dataRole: 'norm', opRole: 'op',
    inputs: [{ dataId: upstreamDataId, portId: 'in' }],
    description: `Pre-Norm 层归一化：对 197 个 Token 各自沿 768 维特征通道独立标准化，稳定深层自注意力训练；Encoder 12 的此层特征直接用于计算 ViT Token-Grid Grad-CAM。`,
    codeLabel: `${name} · Pre-Norm LayerNorm 1`,
    codeSource: `ln_1 = nn.LayerNorm(768, eps=1e-6)
normed_1 = ln_1(z_in)  # ${shape}`,
  }

  const msa: MicroNodeSpec = {
    opId: `${tag}-msa`, dataId: `${tag}-msa-feat`, dataLabel: `${name} MSA 自注意力`,
    opLabel: `${name} · 12-Head 自注意力`, operationId: 'deep-micro-unary', detailKey: `${dKey}_msa`,
    shape: [768, 14, 14], dataRole: 'attention', opRole: 'attention',
    inputs: [{ dataId: ln1.dataId, portId: 'in' }],
    description: `12 头全局多头自注意力（MultiheadAttention, d_model=768, head_dim=64）：让全部 14×14 图块及 [CLS] Token 两两交互建模长程全局语义依赖。`,
    formula: { label: '多头自注意力', latex: '\\mathrm{Attn}(Q,K,V) = \\mathrm{softmax}\\left(\\frac{QK^\\top}{\\sqrt{64}}\\right)V' },
    codeLabel: `${name} · 12-Head Self-Attention`,
    codeSource: `self_attention = nn.MultiheadAttention(embed_dim=768, num_heads=12, batch_first=True)
attn_out, _ = self_attention(normed_1, normed_1, normed_1, need_weights=False)  # ${shape}`,
  }

  const sc1: MicroNodeSpec = {
    opId: `${tag}-sc1`, dataId: `${tag}-sc1-feat`, dataLabel: `${name} 第一残差捷径`,
    opLabel: `${name} · Shortcut 1`, operationId: 'deep-micro-unary', detailKey: upstreamDetailKey,
    shape: [768, 14, 14], dataRole: 'shortcut', opRole: 'op',
    inputs: [{ dataId: upstreamDataId, portId: 'in' }],
    description: `保留进入 ${name} 前的 Token 序列 z_in 经恒等跳跃支路直达第一残差合流点。`,
    codeLabel: `${name} · Residual Shortcut 1`,
    codeSource: `shortcut_1 = z_in  # ${shape}`,
  }

  const add1: MicroNodeSpec = {
    opId: `${tag}-add1`, dataId: `${tag}-add1-feat`, dataLabel: `${name} 第一次残差`,
    opLabel: `${name} · Add1`, operationId: 'deep-micro-merge-2', detailKey: `${dKey}_add1`,
    shape: [768, 14, 14], dataRole: 'merge', opRole: 'add',
    inputs: [{ dataId: msa.dataId, portId: 'a' }, { dataId: sc1.dataId, portId: 'b' }],
    description: '注意力响应与块输入相加，结果分别进入第二次归一化与恒等捷径。热力图展示其中 196 个图块。',
    formula: { label: '注意力残差', latex: 'z_{\\mathrm{mid}}=z_{\\mathrm{in}}+\\mathrm{MSA}(\\mathrm{LN}_1(z_{\\mathrm{in}}))' },
    codeLabel: '第一次相加',
    codeSource: `z_mid = attn_out + shortcut_1  # ${shape}`,
  }

  const ln2: MicroNodeSpec = {
    opId: `${tag}-ln2`, dataId: `${tag}-ln2-feat`, dataLabel: `${name} LN2`,
    opLabel: `${name} · LayerNorm2`, operationId: 'deep-micro-unary', detailKey: `${dKey}_ln2`,
    shape: [768, 14, 14], dataRole: 'norm', opRole: 'op',
    inputs: [{ dataId: add1.dataId, portId: 'in' }],
    description: '仅前馈路径对第一次残差的每个标记沿 768 个通道归一化，随后进入 MLP。',
    formula: { label: '前馈层输入', latex: 'u=\\mathrm{LN}_2(z_{\\mathrm{mid}})' },
    codeLabel: '第二次层归一化',
    codeSource: `ln_2 = nn.LayerNorm(768, eps=1e-6)
normed_2 = ln_2(z_mid)  # ${shape}`,
  }

  const mlp: MicroNodeSpec = {
    opId: `${tag}-mlp`, dataId: `${tag}-mlp-feat`, dataLabel: `${name} MLP (768→3072→768)`,
    opLabel: `${name} · MLP (GELU)`, operationId: 'deep-micro-unary', detailKey: `${dKey}_mlp`,
    shape: [768, 14, 14], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: ln2.dataId, portId: 'in' }],
    description: `逐 Token 前馈网络（4 倍升维 MLP）：Linear(768, 3072) → GELU → Linear(3072, 768)，在每个图块位置独立完成通道维非线性变换。`,
    codeLabel: `${name} · Feed-Forward MLP (GELU)`,
    codeSource: `mlp = nn.Sequential(
    nn.Linear(768, 3072),
    nn.GELU(),
    nn.Linear(3072, 768),
)
mlp_out = mlp(normed_2)  # ${shape}`,
  }

  const sc2: MicroNodeSpec = {
    opId: `${tag}-sc2`, dataId: `${tag}-sc2-feat`, dataLabel: `${name} 第二残差捷径`,
    opLabel: `${name} · Shortcut 2`, operationId: 'deep-micro-unary', detailKey: `${dKey}_add1`,
    shape: [768, 14, 14], dataRole: 'shortcut', opRole: 'op',
    inputs: [{ dataId: add1.dataId, portId: 'in' }],
    description: `将第一残差合流后表示直接跨越 MLP 前馈层传递至第二残差合流点。`,
    codeLabel: `${name} · Residual Shortcut 2`,
    codeSource: `shortcut_2 = z_mid  # ${shape}`,
  }

  const out: MicroNodeSpec = {
    opId: `${tag}-out`, dataId: `${tag}-out-feat`, dataLabel: `${name} 输出 (14×14 网格)`,
    opLabel: `${name} · Add2 块输出`, operationId: 'deep-micro-merge-2', detailKey: `${dKey}_out`,
    shape: [768, 14, 14], dataRole: 'merge', opRole: 'add',
    inputs: [{ dataId: mlp.dataId, portId: 'a' }, { dataId: sc2.dataId, portId: 'b' }],
    description: `第二残差合流 z_out = mlp_out + shortcut_2，去掉 CLS Token 后的 196 个图块重排为 14×14 空间网格展示全局聚焦区域。`,
    codeLabel: `${name} · Add2 Block Output`,
    formula: { label: '前馈残差', latex: 'z_{\\mathrm{out}}=z_{\\mathrm{mid}}+\\mathrm{MLP}(\\mathrm{LN}_2(z_{\\mathrm{mid}}))' },
    codeSource: `z_out = mlp_out + shortcut_2  # ${shape}`,
  }

  const specs = [ln1, msa, sc1, add1, ln2, mlp, sc2, out]
  const stage = stageFromMicroSpecs(
    tag,
    `${name} · Pre-Norm 双残差编码块`,
    `(LN1 + 12-Head MSA ∥ 捷径1 → Add1) 串联 (LN2 + 4×MLP ∥ 捷径2 → Add2)，保持 197×768 Token 序列。`,
    defaultCollapsed,
    defaultCollapsed ? '#4f46e5' : '#0f766e',
    upstreamDataId,
    specs,
    [msa.dataId, ln2.dataId, out.dataId],
  )
  return { specs, stage }
}

let prevData = tokens.dataId
let prevDetail = tokens.detailKey
const encoderBlocks = Array.from({ length: 12 }, (_, idx) => {
  const built = buildEncoderBlock(idx + 1, prevData, prevDetail)
  prevData = built.specs[built.specs.length - 1].dataId
  prevDetail = `enc${idx + 1}_out`
  return built
})

export const vitAlgorithm = buildDeepModelAlgorithm({
  spec: vitSpec,
  description: '完整 ViT-B/16 Vision Transformer 架构（16×16 Patch Embedding + 12 层 Pre-Norm 双残差 Encoder + [CLS] Token 线性分类头）。',
  microSpecs: [patchEmbedNode, tokens, ...encoderBlocks.flatMap(b => b.specs)],
  stages: encoderBlocks.map(b => b.stage),
  globalFeatureLabel: '全局 CLS Token (encoder.ln[:, 0] · 768)',
  globalDim: 768,
  globalPoolNode: {
    id: 'global-pool',
    operationId: 'deep-global-pool',
    label: 'CLS Token 汇聚 · encoder.ln[:, 0]',
    presentationOverrides: {
      description: '对第 12 层编码块输出序列 (1, 197, 768) 执行末端层归一化 encoder.ln，仅截取索引 0 处的 [CLS] 全局分类 Token 作为 768 维整图语义向量送入分类头（此处按 Vision Transformer 序列架构提取 CLS Token，不使用空间平均池化）。',
      formulas: [{ label: 'CLS Token 提取', latex: 'z_{\\mathrm{cls}} = \\mathrm{LayerNorm}(Z^{(12)})_{[:,\\, 0]} \\in \\mathbb{R}^{1\\times 768}' }],
      codeTemplates: [{
        label: 'Encoder LayerNorm + CLS Token Slice',
        language: 'python',
        source: `encoder_ln = nn.LayerNorm(768, eps=1e-6)
normed_tokens = encoder_ln(z_enc12)   # (1, 197, 768)
feat = normed_tokens[:, 0]            # 提取第 0 位 CLS Token -> (1, 768)`,
      }],
    },
  },
  classifyHeadNode: {
    id: 'classify-head',
    operationId: 'deep-classify-head',
    label: 'Linear Head (768→1000) · Softmax & Token Grad-CAM',
    presentationOverrides: {
      description: gradCamClassifyDescription(
        '线性分类头 heads.head = Linear(768, 1000) 直接对 768 维 [CLS] Token 语义向量评分，经 Softmax 转为 ImageNet-1K 概率排行。',
        '第 12 编码块自注意力前 LN1（encoder_layer_11.ln_1，将 196 个图块 Token 重排回 14×14 空间网格；此处图块特征仍直接流向最终 CLS 表征）',
      ),
      formulas: [
        { label: 'Softmax 概率', latex: 'p_i = \\frac{e^{z_i}}{\\sum_{j=1}^{1000} e^{z_j}}' },
        { label: 'Token-Grid Grad-CAM (LN1)', latex: 'L^c = \\mathrm{ReLU}\\Big(\\sum_k \\alpha_k^c A_{\\mathrm{patch}}^k\\Big),\\quad \\alpha_k^c = \\frac{1}{196}\\sum_{i=1}^{14}\\sum_{j=1}^{14}\\frac{\\partial y^c}{\\partial A_{ij}^k}' },
      ],
      codeTemplates: [{
        label: 'ViT Linear Head + Softmax + Token Grad-CAM',
        language: 'python',
        source: `head = nn.Linear(768, 1000)
logits = head(feat)             # (1, 768) -> (1, 1000)
probs, indices = logits[0].softmax(dim=0).topk(topK)

# 以 targetClassIndex（默认首选类）对 Encoder 12 LN1 重排后的 14×14 图块求 Grad-CAM
target = indices[0] if targetClassIndex < 0 else targetClassIndex
grads = torch.autograd.grad(logits[0, target], tokens_enc12_ln1)[0]
patch_grads = grads[:, 1:, :].transpose(1, 2).unflatten(-1, (14, 14))
patch_acts = tokens_enc12_ln1[:, 1:, :].transpose(1, 2).unflatten(-1, (14, 14))
weights = patch_grads.mean(dim=(2, 3), keepdim=True)
cam = torch.relu((weights * patch_acts).sum(dim=1))`,
      }],
    },
  },
})
