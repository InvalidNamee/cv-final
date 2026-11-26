import { createApp } from 'vue'
import PrimeVue from 'primevue/config'
import App from './App.vue'
import { createWorkbenchRouter } from './app/router'
import { workbenchTheme } from './app/theme'
import './app/base.css'

createApp(App).use(createWorkbenchRouter()).use(PrimeVue, { theme: workbenchTheme }).mount('#app')
