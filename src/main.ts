import { computed, createApp, watchEffect } from 'vue'
import { provideGlobalConfig } from 'element-plus'
import zhCN from 'element-plus/es/locale/lang/zh-cn'
import zhTW from 'element-plus/es/locale/lang/zh-tw'
import enUS from 'element-plus/es/locale/lang/en'
import jaJP from 'element-plus/es/locale/lang/ja'
import thTH from 'element-plus/es/locale/lang/th'
import { createPinia } from 'pinia'
import 'element-plus/es/components/base/style/css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import App from './App.vue'
import router from './router'
import i18n from './i18n'
import './composables/useTheme' // 初始化主题（读取 URL 参数 + 监听主框架消息）
import './styles/index.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.use(i18n)
const locales = { 'zh-CN': zhCN, 'zh-TW': zhTW, 'en-US': enUS, 'ja-JP': jaJP, 'th-TH': thTH }
provideGlobalConfig(
  computed(() => ({ locale: locales[i18n.global.locale.value] || zhCN })),
  app,
)
watchEffect(() => {
  document.documentElement.lang = i18n.global.locale.value
})
app.mount('#app')
