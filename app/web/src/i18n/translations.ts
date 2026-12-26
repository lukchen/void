export type Locale = 'zh' | 'en'

// Item 3.10: "all user-visible text is translatable from day one" (rule
// 11) — every string the shell shows goes through this table, not a
// literal in a component. Keeping it a flat dictionary rather than
// pulling in an i18n library: there's no pluralisation or interpolation
// yet, and the full set of strings this ticket needs is small.
const dictionary = {
  zh: {
    'app.title': 'Void',
    'login.title': '登录 Void',
    'login.email': '邮箱',
    'login.password': '密码',
    'login.submit': '登录',
    'login.submitting': '登录中…',
    'login.error.invalid': '邮箱或密码不正确',
    'login.error.rateLimited': '尝试次数过多，请稍后再试',
    'login.error.generic': '登录失败，请重试',
    'nav.overview': '总览',
    'nav.pending': '待处理',
    'nav.data': '数据',
    'nav.import': '导入',
    'nav.settings': '设置',
    'switcher.business': '商户',
    'switcher.store': '门店',
    'switcher.allStores': '所有门店',
    'switcher.logout': '退出登录',
    'switcher.language': '语言',
    'page.comingSoon': '即将上线',
    'page.noMembership': '该账号目前不属于任何商户',
    'app.loading': '加载中…',
  },
  en: {
    'app.title': 'Void',
    'login.title': 'Sign in to Void',
    'login.email': 'Email',
    'login.password': 'Password',
    'login.submit': 'Sign in',
    'login.submitting': 'Signing in…',
    'login.error.invalid': 'Incorrect email or password',
    'login.error.rateLimited': 'Too many attempts — try again later',
    'login.error.generic': 'Sign-in failed — try again',
    'nav.overview': 'Overview',
    'nav.pending': 'Pending',
    'nav.data': 'Data',
    'nav.import': 'Import',
    'nav.settings': 'Settings',
    'switcher.business': 'Business',
    'switcher.store': 'Store',
    'switcher.allStores': 'All stores',
    'switcher.logout': 'Log out',
    'switcher.language': 'Language',
    'page.comingSoon': 'Coming soon',
    'page.noMembership': "This account doesn't belong to any business yet",
    'app.loading': 'Loading…',
  },
} as const satisfies Record<Locale, Record<string, string>>

export type TranslationKey = keyof (typeof dictionary)['zh']

export function translate(locale: Locale, key: TranslationKey): string {
  return dictionary[locale][key]
}

export function isLocale(value: string): value is Locale {
  return value === 'zh' || value === 'en'
}
