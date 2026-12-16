<script setup lang="ts">
import type { SiftArtifactData } from '../../operations/backend/matching'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'

const props = defineProps<DataRendererProps>()
const data = useRenderData<SiftArtifactData>(props)
</script>

<template>
  <section v-if="data" class="wb-stack small" :aria-label="'SIFT ' + data.kind">
    <template v-if="data.kind === 'scale-space'">
      <div v-if="data.sigma !== undefined && data.nOctaveLayers !== undefined" class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">初始 σ {{ data.sigma.toFixed(1) }}</span>
        <span class="wb-chip">八度采样层数 S {{ data.nOctaveLayers }}</span>
        <span class="wb-chip">高斯金字塔 {{ data.nOctaveLayers + 3 }} 层 · DoG {{ data.nOctaveLayers + 2 }} 层</span>
      </div>
      <BackendPng v-if="data.gaussianPyramidImageBase64" :base64="data.gaussianPyramidImageBase64" label="首组多尺度高斯模糊金字塔" />
      <BackendPng v-if="data.dogPyramidImageBase64" :base64="data.dogPyramidImageBase64" label="相邻尺度高斯差分（DoG）响应图" />
    </template>

    <template v-else-if="data.kind === 'keypoints'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">检出关键点 {{ data.keypointCount ?? 0 }} 个</span>
      </div>
      <BackendPng v-if="data.keypointsRichImageBase64" :base64="data.keypointsRichImageBase64" label="Rich Keypoints（圆圈=尺度，射线=主方向）" />
      <div v-if="data.keypoints?.length" class="wb-table-wrap">
        <table class="wb-table" aria-label="SIFT 高响应关键点明细">
          <thead>
            <tr>
              <th>#</th>
              <th>坐标 (x, y)</th>
              <th>尺度 size</th>
              <th>主方向 angle</th>
              <th>响应 response</th>
              <th>Octave</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(kp, idx) in data.keypoints" :key="idx">
              <td>{{ idx + 1 }}</td>
              <td class="numeric">({{ kp.x.toFixed(1) }}, {{ kp.y.toFixed(1) }})</td>
              <td class="numeric">{{ kp.size.toFixed(2) }}</td>
              <td class="numeric">{{ kp.angle.toFixed(1) }}°</td>
              <td class="numeric">{{ kp.response.toFixed(4) }}</td>
              <td class="numeric">{{ kp.octave }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else>
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">关键点 {{ data.keypointCount ?? 0 }} 个</span>
        <span v-if="data.descriptorShape" class="wb-chip">描述子矩阵 {{ data.descriptorShape[0] }} × {{ data.descriptorShape[1] }}</span>
        <span v-if="data.descriptorsPreview" class="wb-chip">L2 均值 {{ data.descriptorsPreview.l2NormMean.toFixed(1) }}</span>
        <span v-if="data.descriptorsPreview" class="wb-chip">均值 {{ data.descriptorsPreview.mean.toFixed(2) }} · σ {{ data.descriptorsPreview.std.toFixed(2) }}</span>
      </div>
      <BackendPng v-if="data.descriptorsPreview?.heatmapImageBase64" :base64="data.descriptorsPreview.heatmapImageBase64"
        label="128 维梯度方向描述子热力图（行=高响应关键点，列=128 维特征）" />
      <div v-if="data.keypointsRichImageBase64" class="wb-subblock">
        <h4 class="wb-subblock-title">关键点尺度与方向对照（附属证据）</h4>
        <BackendPng :base64="data.keypointsRichImageBase64" label="SIFT Rich Keypoints" />
      </div>
      <ul v-if="data.timingMs" class="wb-list" aria-label="SIFT 分步耗时">
        <li v-for="(ms, step) in data.timingMs" :key="step" class="wb-list-item">
          <span class="muted">{{ step }}</span>
          <span>{{ ms.toFixed(1) }} ms</span>
        </li>
      </ul>
    </template>
  </section>
  <p v-else class="small muted">{{ empty ?? '运行后查看' }}</p>
</template>
