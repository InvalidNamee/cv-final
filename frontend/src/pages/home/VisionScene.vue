<script setup lang="ts">
import { useId } from 'vue'

defineProps<{ mode: string }>()
const id = useId()
const scene = '#' + id + '-scene'
const matches = [[67, 45, '#164987'], [128, 137, '#008373'], [153, 109, '#c04d19'], [75, 90, '#623a9e']] as const
const face = 'M181 104 Q174 78 179 45 Q205 53 219 68 Q240 62 261 68 Q277 52 301 45 Q306 79 299 105 Q320 146 282 164 Q244 184 201 165 Q162 145 181 104Z'
const body = 'M190 212 Q178 176 207 148 L277 145 Q311 122 343 150 Q366 172 351 210Z'
const tail = 'M310 198 C389 221 368 155 393 148 C422 140 425 169 410 171 C396 166 413 199 384 217 Q360 233 309 219Z'
</script>

<template>
  <svg viewBox="0 0 480 240" aria-hidden="true" :data-scene="mode" class="scene">
    <defs>
      <pattern :id="id + '-grid'" width="20" height="20" patternUnits="userSpaceOnUse">
        <path d="M20 0H0V20" fill="none" stroke="#72bbef" stroke-opacity=".18" />
      </pattern>
      <g :id="id + '-cat'">
        <path :d="tail" fill="var(--scene-fill, #e99450)" />
        <path :d="body" fill="var(--scene-fill, #e99450)" />
        <path d="M210 208Q202 170 217 156L268 156Q282 181 271 208Z" fill="var(--scene-fill, #fff2d7)" />
        <path d="M296 140q1 25 17 38l-3-40m9 2q3 18 16 29l-2-24M374 178l23 6-21 5m-7 8 16 18-21-13" fill="var(--scene-fill, #b9592b)" />
        <path :d="face" fill="var(--scene-fill, #f6ae65)" />
        <path d="M187 59L210 73 187 90ZM293 59L270 73 293 90Z" fill="var(--scene-fill, #d67854)" />
        <path d="M218 69l13 23-2-26m5 0 6 32 6-32m5 0-2 26 13-23M176 115l23 7-23 2m2 9 19-2-16 10M304 115l-23 7 23 2m-2 9-19-2 16 10" fill="var(--scene-fill, #ba5a2a)" />
        <path d="M199 148Q195 119 222 126L240 111 258 126Q284 120 281 148Q275 171 240 171Q209 170 199 148" fill="var(--scene-fill, #fff3d9)" />
        <g v-for="x in [215, 265]" :key="x">
          <ellipse :cx="x" cy="109" rx="11" ry="13" fill="var(--scene-fill, #203343)" />
          <ellipse :cx="x-3" cy="105" rx="3.5" ry="4" fill="var(--scene-fill, #fff)" />
        </g>
        <path d="M232 129Q240 126 248 129L240 137Z" fill="var(--scene-fill, #633537)" />
        <path d="M240 136v6q-7 8-14 0m14 0q8 8 14 0M208 134l-46-7m47 13-49 3m51 3-38 12m99-24 46-7m-47 13 49 3m-51 3 38 12"
          stroke="var(--whisker, #563830)" stroke-width="2" stroke-linecap="round" fill="none" />
        <path d="M190 209q-1-18 20-18t18 20h-34Zm60 0q-1-18 20-18t18 20h-34Z" fill="var(--scene-fill, #fff3d9)" />
      </g>
      <g :id="id + '-scene'" stroke-linejoin="round">
        <rect width="480" height="240" fill="var(--scene-fill, #c4e0ed)" />
        <circle cx="112" cy="79" r="39" fill="var(--scene-fill, #fff0ba)" />
        <path d="M0 119Q72 78 139 121T305 114T480 95V220H0Z" fill="var(--scene-fill, #96becd)" />
        <path d="M0 160Q82 102 178 152T346 151T480 121V222H0Z" fill="var(--scene-fill, #6895b2)" />
        <path d="M0 178L63 146 95 161 136 139 198 171V213H0ZM342 165l31-20 34 12 45-25 28 17V213H342Z" fill="var(--scene-fill, #457295)" />
        <path d="M56 0h10v210H56ZM395 0h10v210h-10ZM0 28h480v9H0Z" fill="var(--scene-fill, #f5f7ec)" />
        <path d="M0 209h480v31H0Z" fill="var(--scene-fill, #dee9ec)" />
        <path d="M0 224h480v16H0Z" fill="var(--scene-fill, #acc7d5)" />
        <ellipse cx="240" cy="213" rx="149" ry="6" fill="var(--scene-fill, #9bb8c7)" />
        <g fill="var(--scene-fill, #22675f)">
          <path d="M85 174Q30 164 19 113Q73 121 85 174M89 159Q84 103 139 91Q132 143 89 159" />
          <path d="M88 169Q80 111 47 70Q105 86 88 169M86 177Q110 130 154 144Q130 181 86 177" fill="var(--scene-fill, #409589)" />
          <path d="M87 184Q91 134 71 102M86 171l-44-37m46 27 30-43m-27 57 41-23" fill="none" stroke="#174f51" stroke-width="2" />
        </g>
        <path d="M58 173h59l-7 40H65Z" fill="var(--scene-fill, #be613f)" />
        <rect x="53" y="168" width="69" height="10" rx="3" fill="var(--scene-fill, #eb9469)" />
        <use :href="'#' + id + '-cat'" />
      </g>
      <clipPath :id="id + '-crop'"><rect width="226" height="240" rx="8" /></clipPath>
    </defs>

    <use v-if="mode !== 'features'" :href="scene" />
    <g v-if="mode === 'hero' || mode === 'basic'" :class="{ scan: mode === 'hero' }">
      <rect width="480" height="240" fill="#173d65" />
      <rect width="480" height="240" :fill="'url(#' + id + '-grid)'" />
      <use :href="scene" class="edges" stroke="#94cbed" stroke-width="1.4" />
      <use :href="'#' + id + '-cat'" class="edges outline" stroke="#effaff" stroke-width="2" />
      <path v-if="mode === 'basic'" class="trace" :d="face" pathLength="1" stroke="#ffbe74" stroke-width="5" fill="none" />
    </g>
    <g v-if="mode === 'hero'" class="divider">
      <path d="M240 0V240" stroke="white" stroke-width="2" />
      <path d="M234 0h12l-6 8ZM234 240h12l-6-8Z" fill="white" />
    </g>
    <g v-if="mode === 'features'">
      <g v-for="x in [0,254]" :key="x" :transform="'translate(' + x + ' 0)'" :clip-path="'url(#' + id + '-crop)'">
        <rect width="226" height="240" fill="#c4e0ed" />
        <use :href="scene" :x="x ? -146 : -112" :transform="x ? 'translate(0 22) scale(1 .9)' : undefined" />
      </g>
      <g v-for="([x, y, color], index) in matches" :key="x" :style="{ '--lag': index * 30 + 'ms' }"
        :stroke="color" stroke-width="3" fill="white">
        <path :d="'M' + x + ' ' + y + 'l220 ' + (22 - y * .1)" class="trace" pathLength="1" />
        <circle :cx="x" :cy="y" r="7" /><circle :cx="x+220" :cy="y*.9+22" r="7" />
      </g>
    </g>
    <g v-if="mode === 'classification'">
      <rect x="314" y="53" width="145" height="60" rx="9" fill="white" />
      <text x="328" y="94" font-size="35" font-weight="600" fill="#173d65">猫</text>
      <path class="bar" d="M378 80h58" stroke="#255c99" stroke-linecap="round" stroke-width="11" />
    </g>
    <g v-if="mode === 'segmentation'" class="mask" fill="#008779" stroke="#b3fff1" stroke-width="3">
      <path :d="body" /><path :d="tail" /><path :d="face" />
    </g>
    <g v-if="mode === 'detection'" class="box" fill="none" stroke="#0a477e">
      <rect x="162" y="40" width="262" height="190" stroke-width="3" />
      <path d="M162 66V40h26m210 0h26v26m0 138v26h-26m-210 0h-26v-26" stroke-width="9" />
    </g>
    <g v-if="mode === 'tracking'">
      <path class="trace" d="M110 176 Q170 150 240 120" pathLength="1" fill="none" stroke="#008779" stroke-width="4" stroke-linecap="round" stroke-dasharray="8 6" />
      <rect class="box" x="172" y="38" width="136" height="142" rx="6" fill="none" stroke="#008779" stroke-width="4" />
      <rect x="172" y="16" width="54" height="22" rx="4" fill="#008779" />
      <text x="199" y="31" text-anchor="middle" font-size="13" font-weight="700" fill="#ffffff">ID #1</text>
      <circle cx="215" cy="109" r="4" fill="#ffbe74" />
      <circle cx="265" cy="109" r="4" fill="#ffbe74" />
      <circle cx="240" cy="130" r="4" fill="#ffbe74" />
      <circle cx="226" cy="144" r="3.5" fill="#72bbef" />
      <circle cx="254" cy="144" r="3.5" fill="#72bbef" />
    </g>
  </svg>
</template>

<style scoped>
.scene { display: block; width: 100%; overflow: hidden; }
.edges { fill: none; --scene-fill: none; --whisker: #effaff; }
.outline { --scene-fill: #173d65; }
.scan { clip-path: inset(0 0 0 50%); }
.mask { opacity: .72; }
.bar, .box { transform-box: fill-box; transform-origin: center; }
.bar { transform-origin: left; }
.trace { stroke-dasharray: 1; }
@media (prefers-reduced-motion: no-preference) {
  :root:not([data-reduced-motion]) .scan { animation: reveal 1.2s cubic-bezier(.3,.1,.2,1) both; }
  :root:not([data-reduced-motion]) .divider { animation: sweep 1.2s cubic-bezier(.3,.1,.2,1) both; }
  :root:not([data-reduced-motion]) .scene.active .trace { animation: draw .23s ease-out var(--lag, 0ms) backwards; }
  :root:not([data-reduced-motion]) .scene.active .bar { animation: extend .28s ease-out; }
  :root:not([data-reduced-motion]) .scene.active .box { animation: target .28s ease-out; }
  :root:not([data-reduced-motion]) .scene.active .mask { animation: fill-in .32s ease-out; }
}
@keyframes reveal { from { clip-path: inset(0 0 0 100%); } }
@keyframes sweep { from { transform: translateX(50%); } }
@keyframes draw { from { stroke-dashoffset: 1; } }
@keyframes extend { from { transform: scaleX(.1); } }
@keyframes target { from { transform: scale(1.12); } }
@keyframes fill-in { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0); } }
</style>
