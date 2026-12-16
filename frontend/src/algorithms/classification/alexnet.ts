import { DEEP_MODEL_SPECS, preprocessingPort } from '../../operations/backend/classification'
import {
  buildDeepModelAlgorithm,
  convReluCode,
  gradCamClassifyDescription,
  stageFromMicroSpecs,
  type MicroNodeSpec,
} from './shared'

const alexnetSpec = DEEP_MODEL_SPECS.find(spec => spec.id === 'alexnet')!

const HISTORICAL_NOTE = '注：2012 年原论文受限于双块 3 GB GTX 580 显存，曾采用 groups=2 双卡模型并行（通道数 96/256/384/384/256）；2014 年起标准实现及本后端采用的 torchvision IMAGENET1K_V1 权重均已合并为单路卷积（groups=1，通道数 64/192/384/256/256），因此画布按真实单路结构展示。'

const stage1Specs: readonly MicroNodeSpec[] = [
  {
    opId: 'alex-conv1', dataId: 'alex-conv1-feat', dataLabel: 'Conv1 特征 (64×55×55)',
    opLabel: 'Conv1 · 11×11 (stride=4)', operationId: 'deep-micro-from-preprocess', detailKey: 'conv1',
    shape: [64, 55, 55], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: preprocessingPort.id, portId: preprocessingPort.id }],
    description: `使用 11×11 大卷积核、步长 stride=4、填充 padding=2 直接对 3×224×224 输入降采样，输出 64×55×55 特征图捕捉大尺度边缘与色块。\n${HISTORICAL_NOTE}`,
    codeLabel: 'AlexNet Conv1 (11×11 + ReLU)',
    codeSource: convReluCode('conv1', 3, 64, 11, 4, 2, '(1, 3, 224, 224)', '(1, 64, 55, 55)'),
  },
  {
    opId: 'alex-pool1', dataId: 'alex-pool1-feat', dataLabel: 'MaxPool1 特征 (64×27×27)',
    opLabel: 'MaxPool1 · 3×3 (stride=2)', operationId: 'deep-micro-unary', detailKey: 'pool1',
    shape: [64, 27, 27], dataRole: 'pool', opRole: 'pool',
    inputs: [{ dataId: 'alex-conv1-feat', portId: 'in' }],
    description: '执行 3×3 窗口、步长 stride=2 的重叠最大池化（Overlapping Pooling），将特征图从 55×55 压缩至 27×27，通道保持 64。',
    codeLabel: 'AlexNet MaxPool1 (3×3, s=2)',
    codeSource: `maxpool1 = nn.MaxPool2d(kernel_size=3, stride=2, padding=0)
out = maxpool1(x)  # (1, 64, 55, 55) -> (1, 64, 27, 27)`,
  },
  {
    opId: 'alex-conv2', dataId: 'alex-conv2-feat', dataLabel: 'Conv2 特征 (192×27×27)',
    opLabel: 'Conv2 · 5×5 (64→192)', operationId: 'deep-micro-unary', detailKey: 'conv2',
    shape: [192, 27, 27], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: 'alex-pool1-feat', portId: 'in' }],
    description: '使用 5×5 中等卷积核（stride=1, padding=2）将 64 通道扩展为 192 通道（空间保持 27×27），组合局部纹理部件；2012 双卡版此层曾设 groups=2、本单路权重使用 groups=1 全通道连接。',
    codeLabel: 'AlexNet Conv2 (5×5 + ReLU)',
    codeSource: convReluCode('conv2', 64, 192, 5, 1, 2, '(1, 64, 27, 27)', '(1, 192, 27, 27)'),
  },
  {
    opId: 'alex-pool2', dataId: 'alex-pool2-feat', dataLabel: 'MaxPool2 特征 (192×13×13)',
    opLabel: 'MaxPool2 · 3×3 (stride=2)', operationId: 'deep-micro-unary', detailKey: 'pool2',
    shape: [192, 13, 13], dataRole: 'pool', opRole: 'pool',
    inputs: [{ dataId: 'alex-conv2-feat', portId: 'in' }],
    description: '再次执行 3×3 步长 2 重叠最大池化，将空间分辨率从 27×27 降至 13×13（通道 192），送入深层 3×3 卷积栈。',
    codeLabel: 'AlexNet MaxPool2 (3×3, s=2)',
    codeSource: `maxpool2 = nn.MaxPool2d(kernel_size=3, stride=2, padding=0)
out = maxpool2(x)  # (1, 192, 27, 27) -> (1, 192, 13, 13)`,
  },
]

const stage2Specs: readonly MicroNodeSpec[] = [
  {
    opId: 'alex-conv3', dataId: 'alex-conv3-feat', dataLabel: 'Conv3 特征 (384×13×13)',
    opLabel: 'Conv3 · 3×3 (192→384)', operationId: 'deep-micro-unary', detailKey: 'conv3',
    shape: [384, 13, 13], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: 'alex-pool2-feat', portId: 'in' }],
    description: '第 3–5 层收敛为连续 3×3 小卷积核（stride=1, padding=1）：Conv3 将通道扩至峰值 384，空间尺寸保持 13×13。',
    codeLabel: 'AlexNet Conv3 (3×3 + ReLU)',
    codeSource: convReluCode('conv3', 192, 384, 3, 1, 1, '(1, 192, 13, 13)', '(1, 384, 13, 13)'),
  },
  {
    opId: 'alex-conv4', dataId: 'alex-conv4-feat', dataLabel: 'Conv4 特征 (256×13×13)',
    opLabel: 'Conv4 · 3×3 (384→256)', operationId: 'deep-micro-unary', detailKey: 'conv4',
    shape: [256, 13, 13], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: 'alex-conv3-feat', portId: 'in' }],
    description: '使用 3×3 卷积（stride=1, padding=1）将特征通道由 384 精炼至 256（2012 双卡版此层为 groups=2、单路版为 groups=1）。',
    codeLabel: 'AlexNet Conv4 (3×3 + ReLU)',
    codeSource: convReluCode('conv4', 384, 256, 3, 1, 1, '(1, 384, 13, 13)', '(1, 256, 13, 13)'),
  },
  {
    opId: 'alex-conv5', dataId: 'alex-conv5-feat', dataLabel: 'Conv5 特征 (256×13×13)',
    opLabel: 'Conv5 · 3×3 (256→256)', operationId: 'deep-micro-unary', detailKey: 'conv5',
    shape: [256, 13, 13], dataRole: 'conv', opRole: 'conv',
    inputs: [{ dataId: 'alex-conv4-feat', portId: 'in' }],
    description: '末层 3×3 卷积（stride=1, padding=1）输出 256×13×13 高阶部件激活图；Grad-CAM 直接在此层提取通道梯度权重（2012 双卡版此层同样为 groups=2，单路版为 groups=1）。',
    codeLabel: 'AlexNet Conv5 (3×3 + ReLU)',
    codeSource: convReluCode('conv5', 256, 256, 3, 1, 1, '(1, 256, 13, 13)', '(1, 256, 13, 13)'),
  },
  {
    opId: 'alex-pool5', dataId: 'alex-pool5-feat', dataLabel: 'MaxPool5 特征 (256×6×6)',
    opLabel: 'MaxPool5 · 3×3 (stride=2)', operationId: 'deep-micro-unary', detailKey: 'pool5',
    shape: [256, 6, 6], dataRole: 'pool', opRole: 'pool',
    inputs: [{ dataId: 'alex-conv5-feat', portId: 'in' }],
    description: '最终 3×3 步长 2 最大池化将 13×13 空间特征降至 6×6×256，紧接自适应池化与三层全连接分类头。',
    codeLabel: 'AlexNet MaxPool5 (3×3, s=2)',
    codeSource: `maxpool5 = nn.MaxPool2d(kernel_size=3, stride=2, padding=0)
out = maxpool5(x)  # (1, 256, 13, 13) -> (1, 256, 6, 6)`,
  },
]

export const alexnetAlgorithm = buildDeepModelAlgorithm({
  spec: alexnetSpec,
  description: `11×11→5×5→3×3 核尺寸递减五卷积经典 CNN 与 3 层全连接头（按实际 torchvision 单路 weights=IMAGENET1K_V1 建模；注：2012 双 GTX 580 论文的 groups=2 并行为显存妥协，2014 起已合并为单路）。`,
  microSpecs: [...stage1Specs, ...stage2Specs],
  stages: [
    stageFromMicroSpecs(
      'alexnet-shallow',
      '浅层大核卷积 (11×11→5×5)',
      '使用 11×11 步长 4 快速降维与 5×5 卷积提取底层纹理（64→192 通道）。',
      false,
      '#2563eb',
      preprocessingPort.id,
      stage1Specs,
      ['alex-conv1-feat', 'alex-conv2-feat', 'alex-pool2-feat'],
    ),
    stageFromMicroSpecs(
      'alexnet-deep',
      '深层 3×3 卷积栈 (Conv3–5)',
      '连续三层 3×3 小核提取高阶部件语义（192→384→256 通道）并经 MaxPool5 输出 256×6×6。',
      false,
      '#0f766e',
      'alex-pool2-feat',
      stage2Specs,
      ['alex-conv3-feat', 'alex-conv5-feat', 'alex-pool5-feat'],
    ),
  ],
  globalFeatureLabel: '全局展平特征 (avgpool 6×6 · 9216)',
  globalDim: 9216,
  globalPoolNode: {
    id: 'global-pool',
    operationId: 'deep-global-pool',
    label: '自适应池化 6×6 · Flatten(9216)',
    presentationOverrides: {
      description: '执行 AdaptiveAvgPool2d((6, 6)) 保证任意输入尺寸稳定输出 256×6×6 张量，再经 Flatten 展平为 9216 维向量送入三层全连接分类头（保留了早期 CNN 对空间网格排列的敏感度）。',
      formulas: [{ label: '自适应池化展平', latex: '\\mathbb{R}^{1\\times 256\\times 6\\times 6} \\xrightarrow{\\mathrm{Flatten}} \\mathbb{R}^{1\\times 9216}' }],
      codeTemplates: [{
        label: 'AdaptiveAvgPool2d((6, 6)) + Flatten',
        language: 'python',
        source: `avgpool = nn.AdaptiveAvgPool2d((6, 6))
pooled = avgpool(x)             # (1, 256, 6, 6)
feat = torch.flatten(pooled, 1) # -> (1, 9216)`,
      }],
    },
  },
  classifyHeadNode: {
    id: 'classify-head',
    operationId: 'deep-classify-head',
    label: '3 层 FC (9216→4096→4096→1000) · Softmax & Grad-CAM',
    presentationOverrides: {
      description: gradCamClassifyDescription(
        'AlexNet 采用经典 3 层大参数全连接分类头（Dropout(0.5) + Linear(9216, 4096) + ReLU → Dropout(0.5) + Linear(4096, 4096) + ReLU → Linear(4096, 1000)），在推理阶段 Dropout 自动关闭直通，随后由 Softmax 映射为 1000 类概率分布（总计约 6110 万参数中逾九成集中于此全连接头）。',
        'Conv5（features.10，13×13×256）',
      ),
      formulas: [
        { label: 'Softmax 概率', latex: 'p_i = \\frac{e^{z_i}}{\\sum_{j=1}^{1000} e^{z_j}}' },
        { label: 'Grad-CAM (Conv5)', latex: 'L^c = \\mathrm{ReLU}\\Big(\\sum_k \\alpha_k^c A^k\\Big),\\quad \\alpha_k^c = \\frac{1}{169}\\sum_{i=1}^{13}\\sum_{j=1}^{13}\\frac{\\partial y^c}{\\partial A_{ij}^k}' },
      ],
      codeTemplates: [{
        label: '3-Layer FC Classifier + Softmax + Grad-CAM',
        language: 'python',
        source: `classifier = nn.Sequential(
    nn.Dropout(p=0.5),
    nn.Linear(256 * 6 * 6, 4096),
    nn.ReLU(inplace=True),
    nn.Dropout(p=0.5),
    nn.Linear(4096, 4096),
    nn.ReLU(inplace=True),
    nn.Linear(4096, 1000),
)
logits = classifier(feat)       # (1, 9216) -> (1, 1000)
probs, indices = logits[0].softmax(dim=0).topk(topK)

# 以 targetClassIndex（默认首选类）对 Conv5 特征图求 Grad-CAM
target = indices[0] if targetClassIndex < 0 else targetClassIndex
grads = torch.autograd.grad(logits[0, target], feat_conv5)[0]
weights = grads.mean(dim=(2, 3), keepdim=True)
cam = torch.relu((weights * feat_conv5).sum(dim=1))`,
      }],
    },
  },
})
