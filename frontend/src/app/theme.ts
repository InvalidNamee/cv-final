import { definePreset } from '@primeuix/themes'
import Aura from '@primeuix/themes/aura'

// 色阶只使用既定配色：未单独定义的档位复用相邻的配色值，避免回落到 Aura 默认的暖灰或绿色
const ink = '#18202c'
const muted = '#556275'
const control = '#9aa7b8'

export const workbenchTheme = {
  preset: definePreset(Aura, {
    semantic: {
      primary: {
        50: '#e8f0fa', 100: '#d3e2f5', 200: '#b7d0ee', 300: '#4f82bd', 400: '#356ba8', 500: '#255c99',
        600: '#1c4778', 700: '#15375e', 800: '#102b4a', 900: '#0b1e34', 950: '#071423',
      },
      colorScheme: { light: {
        surface: {
          0: '#ffffff', 50: '#ffffff', 100: '#f4f6f9', 200: '#e9eef5', 300: '#d6dee8', 400: control,
          500: muted, 600: muted, 700: ink, 800: ink, 900: ink, 950: ink,
        },
        primary: { color: '#255c99', contrastColor: '#ffffff', hoverColor: '#1c4778', activeColor: '#15375e' },
        formField: { borderColor: control, hoverBorderColor: muted, color: ink },
        content: { background: '#ffffff', borderColor: '#d6dee8', color: ink },
        text: { color: ink, hoverColor: ink, mutedColor: muted, hoverMutedColor: ink },
      } },
    },
  }),
  options: { darkModeSelector: false },
}
