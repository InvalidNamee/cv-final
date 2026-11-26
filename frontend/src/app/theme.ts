import { definePreset } from '@primeuix/themes'
import Aura from '@primeuix/themes/aura'

// 色阶只使用既定配色：未单独定义的档位复用相邻的配色值，避免回落到 Aura 默认的冷灰或绿色
const ink = '#292622'
const muted = '#666057'
const control = '#8f877a'

export const workbenchTheme = {
  preset: definePreset(Aura, {
    semantic: {
      primary: {
        50: '#faede6', 100: '#f3ded2', 200: '#f3ded2', 300: '#a34c33', 400: '#a34c33', 500: '#a34c33',
        600: '#913f29', 700: '#773421', 800: '#773421', 900: '#773421', 950: '#773421',
      },
      colorScheme: { light: {
        surface: {
          0: '#fffdf8', 50: '#fffdf8', 100: '#f6f3ec', 200: '#efeae0', 300: '#ddd6ca', 400: control,
          500: muted, 600: muted, 700: ink, 800: ink, 900: ink, 950: ink,
        },
        primary: { color: '#a34c33', contrastColor: '#ffffff', hoverColor: '#913f29', activeColor: '#773421' },
        formField: { borderColor: control, hoverBorderColor: muted, color: ink },
        content: { background: '#fffdf8', borderColor: '#ddd6ca', color: ink },
        text: { color: ink, hoverColor: ink, mutedColor: muted, hoverMutedColor: ink },
      } },
    },
  }),
  options: { darkModeSelector: false },
}
