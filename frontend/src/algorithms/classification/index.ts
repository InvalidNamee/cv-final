import { grouped } from '../shared/stages'
import type { Algorithm, Port } from '../../core/schema/pipeline'
import { PYTHON_BACKEND } from '../../executors/backend/spec'
import {
  bowHistPort,
  classificationGroups,
  fusedHistPort,
  grayImagePort,
  hogMapPort,
  hsvHistPort,
  lbpHistPort,
  lbpMapPort,
  predictionPort,
  resizedImagePort,
  siftKeypointsPort,
  topKControl,
} from '../../operations/backend/classification'
import { rgba } from '../../operations/opencv/schemas'
import { artifactNode, artifactView as view, classicImageContract, input, output } from '../shared/classicImage'
import { alexnetAlgorithm } from './alexnet'
import { mobilenetV3Algorithm } from './mobilenetV3'
import { resnet18Algorithm } from './resnet18'
import { vgg16Algorithm } from './vgg16'
import { vitAlgorithm } from './vit'
import { googlenetAlgorithm } from './googlenet'

const sourceNode = artifactNode('original', '输入图像', rgba, [view('image', { image: 'original' })])

function imagePortNode(port: Port) {
  return artifactNode(port.id, port.name, port.schema, [view('image', { image: port.id })])
}

function customNode(port: Port, rendererId: string, pngField?: string) {
  const main = view(rendererId, { data: port.id })
  return artifactNode(port.id, port.name, port.schema,
    pngField ? [main, view('backend-image', { image: port.id }, { pngField })] : [main])
}

function traditionalBindings(entryOperationId: string) {
  return { [topKControl.id]: [{ operationNodeId: entryOperationId, parameterId: topKControl.id }] }
}

const bowSvmAlgorithm: Algorithm = {
  id: 'bow_svm',
  name: classificationGroups[0].models[0].name,
  description: classificationGroups[0].models[0].description,
  version: '2.0.0',
  executorId: PYTHON_BACKEND.id,
  tags: ['classification', 'traditional'],
  sampleContract: classicImageContract,
  sampleBindings: { image: 'original' },
  defaultSampleIds: [],
  parameters: [topKControl],
  parameterBindings: traditionalBindings('resize-128'),
  pipeline: {
    id: 'bow_svm-pipeline',
    inputNodeIds: ['original'],
    outputNodeIds: [predictionPort.id],
    dataNodes: [
      sourceNode,
      imagePortNode(resizedImagePort),
      imagePortNode(siftKeypointsPort),
      customNode(bowHistPort, 'classification-traditional'),
      customNode(predictionPort, 'classification-predictions'),
    ],
    operationNodes: [
      { id: 'resize-128', operationId: 'trad-resize-128', parameterOverrides: { modelId: 'bow_svm' }, editableParameters: [] },
      { id: 'extract-sift', operationId: 'trad-bow-sift' },
      { id: 'encode-bow', operationId: 'trad-bow-encode' },
      { id: 'svm-classify', operationId: 'trad-svm-classify' },
    ],
    edges: [
      input('original', 'resize-128', 'image'),
      output('resize-128', resizedImagePort.id),
      input(resizedImagePort.id, 'extract-sift', resizedImagePort.id),
      output('extract-sift', siftKeypointsPort.id),
      input(siftKeypointsPort.id, 'encode-bow', siftKeypointsPort.id),
      output('encode-bow', bowHistPort.id),
      input(bowHistPort.id, 'svm-classify', bowHistPort.id),
      output('svm-classify', predictionPort.id),
    ],
    stages: [],
  },
}

const hogSvmAlgorithm: Algorithm = {
  id: 'hog_svm',
  name: classificationGroups[0].models[1].name,
  description: classificationGroups[0].models[1].description,
  version: '2.0.0',
  executorId: PYTHON_BACKEND.id,
  tags: ['classification', 'traditional'],
  sampleContract: classicImageContract,
  sampleBindings: { image: 'original' },
  defaultSampleIds: [],
  parameters: [topKControl],
  parameterBindings: traditionalBindings('preprocess-hog'),
  pipeline: {
    id: 'hog_svm-pipeline',
    inputNodeIds: ['original'],
    outputNodeIds: [predictionPort.id],
    dataNodes: [
      sourceNode,
      imagePortNode(grayImagePort),
      customNode(hogMapPort, 'classification-traditional', 'imageBase64'),
      customNode(predictionPort, 'classification-predictions'),
    ],
    operationNodes: [
      { id: 'preprocess-hog', operationId: 'trad-hog-preprocess', parameterOverrides: { modelId: 'hog_svm' }, editableParameters: [] },
      { id: 'extract-hog', operationId: 'trad-hog-extract' },
      { id: 'hog-svm-classify', operationId: 'trad-hog-classify' },
    ],
    edges: [
      input('original', 'preprocess-hog', 'image'),
      output('preprocess-hog', grayImagePort.id),
      input(grayImagePort.id, 'extract-hog', grayImagePort.id),
      output('extract-hog', hogMapPort.id),
      input(hogMapPort.id, 'hog-svm-classify', hogMapPort.id),
      output('hog-svm-classify', predictionPort.id),
    ],
    stages: [],
  },
}

const lbpColorTreeAlgorithm: Algorithm = {
  id: 'lbp_color_tree',
  name: classificationGroups[0].models[2].name,
  description: classificationGroups[0].models[2].description,
  version: '2.0.0',
  executorId: PYTHON_BACKEND.id,
  tags: ['classification', 'traditional'],
  sampleContract: classicImageContract,
  sampleBindings: { image: 'original' },
  defaultSampleIds: [],
  parameters: [topKControl],
  parameterBindings: traditionalBindings('resize-128'),
  pipeline: {
    id: 'lbp_color_tree-pipeline',
    inputNodeIds: ['original'],
    outputNodeIds: [predictionPort.id],
    dataNodes: [
      sourceNode,
      imagePortNode(resizedImagePort),
      imagePortNode(lbpMapPort),
      customNode(lbpHistPort, 'classification-traditional'),
      customNode(hsvHistPort, 'classification-traditional'),
      customNode(fusedHistPort, 'classification-traditional'),
      customNode(predictionPort, 'classification-predictions'),
    ],
    operationNodes: [
      { id: 'resize-128', operationId: 'trad-resize-128', parameterOverrides: { modelId: 'lbp_color_tree' }, editableParameters: [] },
      { id: 'extract-lbp', operationId: 'trad-lbp-extract' },
      { id: 'extract-hsv', operationId: 'trad-hsv-extract' },
      { id: 'concat-features', operationId: 'trad-lbp-concat' },
      { id: 'tree-classify', operationId: 'trad-tree-classify' },
    ],
    edges: [
      input('original', 'resize-128', 'image'),
      output('resize-128', resizedImagePort.id),
      input(resizedImagePort.id, 'extract-lbp', resizedImagePort.id),
      output('extract-lbp', lbpMapPort.id),
      output('extract-lbp', lbpHistPort.id),
      input(resizedImagePort.id, 'extract-hsv', resizedImagePort.id),
      output('extract-hsv', hsvHistPort.id),
      input(lbpHistPort.id, 'concat-features', lbpHistPort.id),
      input(hsvHistPort.id, 'concat-features', hsvHistPort.id),
      output('concat-features', fusedHistPort.id),
      input(fusedHistPort.id, 'tree-classify', fusedHistPort.id),
      output('tree-classify', predictionPort.id),
    ],
    stages: [],
  },
}

export const classificationExperiments: Algorithm[] = [
  grouped(bowSvmAlgorithm,
    ['local', '缩放与 SIFT 描述', ['resize-128', 'extract-sift']],
    ['classifier', '词频编码与 SVM', ['encode-bow', 'svm-classify']]),
  grouped(hogSvmAlgorithm,
    ['features', '灰度与 HOG 特征', ['preprocess-hog', 'extract-hog']],
    ['classifier', 'SVM 决策', ['hog-svm-classify']]),
  grouped(lbpColorTreeAlgorithm,
    ['texture-color-features', '纹理与颜色特征提取', ['resize-128', 'extract-lbp', 'extract-hsv']],
    ['classifier', '特征拼接与决策树', ['concat-features', 'tree-classify']]),
  alexnetAlgorithm,
  vgg16Algorithm,
  googlenetAlgorithm,
  resnet18Algorithm,
  mobilenetV3Algorithm,
  vitAlgorithm,
]
