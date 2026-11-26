<script setup lang="ts">
// 通用计算机视觉流程示意：图像 → 卷积与特征图 → 网络 → 输出
const tones = ['#fffdf8', '#efeae0', '#ddd6ca', '#8f877a']
const pixels = Array.from({ length: 36 }, (_, index) => {
  const row = Math.floor(index / 6)
  const column = index % 6
  const level = Math.max(0, 3 - Math.abs(row - column) - (row + column > 7 ? 1 : 0))
  return { x: 12 + column * 20, y: 52 + row * 20, fill: tones[level] }
})
const layers = [[64, 94, 124, 154], [79, 109, 139], [94, 124]].map((rows, index) =>
  rows.map((y) => ({ x: 336 + index * 50, y })),
)
const links = layers.slice(0, -1).flatMap((layer, index) =>
  layer.flatMap((from) => layers[index + 1].map((to) => ({ from, to }))),
)
const highlighted = [layers[0][1], layers[1][1], layers[2][0]]
</script>

<template>
  <svg class="cv-pipeline" viewBox="0 0 520 220" role="img" aria-label="计算机视觉流程示意：图像、卷积与特征图、网络、输出">
    <defs>
      <marker id="cv-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto">
        <path d="M0 0 8 4 0 8z" fill="#8f877a" />
      </marker>
    </defs>

    <g>
      <rect v-for="(pixel, index) in pixels" :key="index" :x="pixel.x" :y="pixel.y" width="20" height="20"
        :fill="pixel.fill" stroke="#ddd6ca" />
      <rect x="32" y="72" width="60" height="60" fill="none" stroke="#a34c33" stroke-width="2.5" rx="2" />
    </g>

    <g fill="#fffdf8" stroke="#8f877a" stroke-width="1.5">
      <rect x="184" y="56" width="84" height="84" rx="4" />
      <rect x="194" y="66" width="84" height="84" rx="4" />
      <rect x="204" y="76" width="84" height="84" rx="4" />
    </g>
    <g fill="none" stroke="#666057" stroke-width="1.5" stroke-linecap="round">
      <path d="M216 146 246 96 276 146" />
      <path d="M222 96h22" />
    </g>
    <circle cx="246" cy="96" r="4" fill="#a34c33" />

    <g stroke="#ddd6ca" stroke-width="1">
      <line v-for="(link, index) in links" :key="index" :x1="link.from.x" :y1="link.from.y" :x2="link.to.x" :y2="link.to.y" />
    </g>
    <polyline :points="highlighted.map((node) => `${node.x},${node.y}`).join(' ')" fill="none" stroke="#a34c33" stroke-width="2" />
    <g v-for="(layer, index) in layers" :key="index">
      <circle v-for="node in layer" :key="node.y" :cx="node.x" :cy="node.y" r="7"
        :fill="highlighted.includes(node) ? '#a34c33' : '#fffdf8'" stroke="#666057" stroke-width="1.5" />
    </g>

    <g>
      <rect x="470" y="88" width="38" height="10" rx="3" fill="#a34c33" />
      <rect x="470" y="106" width="24" height="10" rx="3" fill="#ddd6ca" />
      <rect x="470" y="124" width="14" height="10" rx="3" fill="#ddd6ca" />
    </g>

    <g stroke="#8f877a" stroke-width="1.5" marker-end="url(#cv-arrow)">
      <line x1="140" y1="112" x2="174" y2="112" />
      <line x1="296" y1="112" x2="322" y2="112" />
      <line x1="440" y1="112" x2="462" y2="112" />
    </g>

    <g fill="#666057" font-size="13" text-anchor="middle">
      <text x="72" y="196">图像</text>
      <text x="236" y="196">卷积与特征图</text>
      <text x="386" y="196">网络</text>
      <text x="489" y="196">输出</text>
    </g>
  </svg>
</template>

<style scoped>
.cv-pipeline { display: block; width: 100%; height: auto; font-family: var(--font-sans); }
</style>
