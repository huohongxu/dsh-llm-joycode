/**
 * dsh-llm-joycode — Web 端半身（设置页 + 侧栏面板）。
 *
 * 三个座位都指向同一份诊断面板：
 * - `settings.section`：设置 → JoyCode，与 trae 一样作为独立设置页出现；
 * - `settings.section.icon`：该设置页在左侧导航里的图标；
 * - `sidebar.panellist` + `main`：左侧栏图标与点开后的整页。
 *
 * 面板内容：
 * - 本机 joycode-shim 是否健康（端口、服务名、PID）；
 * - 插件声明的模型与 shim 实际返回的模型是否一致（不一致会标红提示）；
 * - 一键重新探测。
 *
 * 页面数据全部来自同源接口 `/api/joycode-console`，由 Host 半身提供。
 *
 * @module dsh-llm-joycode/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-llm-joycode',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-llm-joycode'
    const API = 'api/joycode-console'
    /** 设置页的 section id 与侧栏行的 id 都取包名，两者必须一致才能共用同一套图标与文案。 */
    const SECTION_ID = 'dsh-llm-joycode'

    const ZH = {
      title: 'JoyCode',
      status: '状态',
      registered: '已注册',
      unregistered: '未注册',
      healthy: '正常',
      unhealthy: '异常',
      provider: '供应商',
      providerRegistered: '模型选择器注册',
      shimHealth: 'shim 连接',
      modelCount: '可选模型',
      baseUrl: '接口地址',
      shimPid: 'shim 进程',
      models: '模型',
      modelId: '模型 ID',
      vision: '视觉',
      reasoning: '推理',
      drift: '插件声明的模型与 shim 实际返回不一致',
      driftMissing: 'shim 缺少',
      driftExtra: 'shim 多出',
      refresh: '重新探测',
      refreshing: '探测中…',
      saved: '已保存',
      refreshFailed: '刷新失败',
      loading: '读取中…',
      failed: '读取失败',
      retry: '重试',
      yes: '支持',
      no: '不支持',
      none: '无',
      tip: '这个面板只是诊断用。真正使用 JoyCode 模型，请在输入框的模型选择器里选 JoyCode 分组。',
    }

    const EN = {
      title: 'JoyCode',
      status: 'Status',
      registered: 'Registered',
      unregistered: 'Not registered',
      healthy: 'Healthy',
      unhealthy: 'Unhealthy',
      provider: 'Provider',
      providerRegistered: 'Model selector',
      shimHealth: 'shim link',
      modelCount: 'Models',
      baseUrl: 'Endpoint',
      shimPid: 'shim pid',
      models: 'Models',
      modelId: 'Model ID',
      vision: 'Vision',
      reasoning: 'Reasoning',
      drift: 'Declared models differ from what the shim returns',
      driftMissing: 'missing on shim',
      driftExtra: 'extra on shim',
      refresh: 'Probe again',
      refreshing: 'Probing…',
      saved: 'Saved',
      refreshFailed: 'Refresh failed',
      loading: 'Loading…',
      failed: 'Failed to load',
      retry: 'Retry',
      yes: 'Yes',
      no: 'No',
      none: 'None',
      tip: 'This panel is diagnostic only. To actually use JoyCode models, pick the JoyCode group in the composer model selector.',
    }

    /** 侧栏图标：菱形底 + 闪电，表示「接进来的额度」。 */
    function Icon({ size = 20, active = false }) {
      const edge = typeof size === 'number' ? size : 20
      return h('svg', {
        width: edge, height: edge, viewBox: '0 0 32 32', fill: 'none', 'aria-hidden': true,
      },
      h('path', {
        d: 'M16 2.9 29.1 16 16 29.1 2.9 16Z',
        fill: active ? 'var(--dsw-alias-brand-primary)' : 'currentColor',
        opacity: active ? 1 : 0.75,
      }),
      h('path', {
        d: 'M18.2 8.6 11 17.3h4.3l-1.5 6.1 7.2-8.7h-4.3Z',
        fill: 'var(--dsw-alias-bg-base)',
      }))
    }

    function resolveUrl(path) {
      try {
        const base = new URL(document.baseURI)
        if (!base.pathname.endsWith('/')) base.pathname += '/'
        return new URL(path.replace(/^\/+/, ''), base.href).href
      } catch {
        return path
      }
    }

    async function callApi(path, method = 'GET') {
      const response = await fetch(resolveUrl(`${API}${path}`), { method, cache: 'no-store' })
      const payload = await response.json().catch(() => null)
      if (!response.ok || payload === null || payload.ok !== true) {
        throw new Error(payload?.error ?? `HTTP ${response.status}`)
      }
      return payload.data
    }

    const pill = (color) => ({
      display: 'inline-flex', alignItems: 'center', gap: 4, padding: '1px 7px',
      borderRadius: 999, fontSize: 11.5, lineHeight: '18px', whiteSpace: 'nowrap',
      color, background: `${color}1f`,
    })

    const card = {
      border: '1px solid var(--dsw-alias-border-l1, #e5e5e5)',
      borderRadius: 10,
      padding: '12px 14px',
      background: 'var(--dsw-alias-bg-base, #fff)',
    }

    /** 结果提示条：成功绿、失败红，与 CodeBuddy 插件样式一致。 */
    function noticeBar(kind, text) {
      const color = kind === 'ok'
        ? 'var(--dsw-alias-label-success, #0a8f4a)'
        : 'var(--dsw-alias-label-error, #d33)'
      return h('div', {
        style: { ...card, padding: '8px 12px', fontSize: 12.5, color, borderColor: color },
      }, text)
    }

    function Stat({ label, value, tone }) {
      return h('div', { style: { ...card, minWidth: 150, flex: '1 1 150px' } },
        h('div', { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary, #888)' } }, label),
        h('div', { style: { marginTop: 4, fontSize: 15, fontWeight: 600, color: tone ?? 'var(--dsw-alias-label-primary, #222)' } }, value))
    }

    /** 设置页左侧导航的图标：宿主只给图片，按钮与文字由它自己包。 */
    function SettingsIcon(props) {
      const edge = typeof props?.size === 'number' && props.size > 0 ? props.size : 16
      return h(Icon, { size: edge, active: props?.active !== false })
    }

    function JoyCodePage({ t }) {
      const translate = typeof t === 'function' ? t : (key) => key
      const [state, setState] = React.useState({ status: 'loading', data: null, error: null })
      const [busy, setBusy] = React.useState(false)
      /** 一次性的结果提示，与 CodeBuddy 插件同款：成功「已保存」、失败「刷新失败：原因」。 */
      const [notice, setNotice] = React.useState(null)

      const load = React.useCallback(async (probe) => {
        const manual = probe === true
        setBusy(manual)
        setNotice(null)
        setState((previous) => ({ ...previous, status: previous.data === null ? 'loading' : 'refreshing' }))
        try {
          setState({ status: 'ready', data: await callApi(manual ? '/refresh' : '/state', manual ? 'POST' : 'GET'), error: null })
          if (manual) setNotice({ kind: 'ok', message: null })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (manual) {
            // 手动探测失败时保留上一次的数据，只降级提示，避免整页被错误页顶掉。
            setState((previous) => (previous.data === null
              ? { status: 'error', data: null, error: message }
              : { ...previous, status: 'ready' }))
            setNotice({ kind: 'err', message })
          } else {
            setState({ status: 'error', data: null, error: message })
          }
        } finally {
          setBusy(false)
        }
      }, [])

      React.useEffect(() => { void load(false) }, [load])

      if (state.status === 'loading') {
        return h('div', { style: { padding: 24, color: 'var(--dsw-alias-label-secondary, #888)' } }, translate('loading'))
      }
      if (state.status === 'error') {
        return h('div', { style: { padding: 24 } },
          h('div', { style: { color: 'var(--dsw-alias-label-error, #d33)', marginBottom: 10 } },
            `${translate('failed')}：${state.error}`),
          h('button', { type: 'button', onClick: () => { void load(false) } }, translate('retry')))
      }

      const data = state.data ?? {}
      const shim = data.shim ?? {}
      const models = Array.isArray(data.models) ? data.models : []
      const shimModels = Array.isArray(data.shimModels) ? data.shimModels : []
      const declared = models.map((model) => model.id)
      const missing = shimModels.length === 0 ? [] : declared.filter((id) => !shimModels.includes(id))
      const extra = shimModels.filter((id) => !declared.includes(id))
      const healthy = shim.healthy === true
      const registered = data.registered === true

      return h('div', { style: { padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: 14, overflow: 'auto' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
          h('div', { style: { fontSize: 16, fontWeight: 650 } }, translate('title')),
          h('span', { style: pill(registered ? 'var(--dsw-alias-label-success, #0a8f4a)' : 'var(--dsw-alias-label-error, #d33)') },
            registered ? translate('registered') : translate('unregistered')),
          h('span', { style: pill(healthy ? 'var(--dsw-alias-label-success, #0a8f4a)' : 'var(--dsw-alias-label-error, #d33)') },
            healthy ? translate('healthy') : translate('unhealthy')),
          h('button', {
            type: 'button',
            disabled: busy,
            onClick: () => { void load(true) },
            style: {
              marginLeft: 'auto', padding: '5px 12px', borderRadius: 7, fontSize: 12.5, cursor: busy ? 'default' : 'pointer',
              border: '1px solid var(--dsw-alias-border-l1, #e0e0e0)', background: 'transparent',
              color: 'var(--dsw-alias-label-primary, #222)', opacity: busy ? 0.5 : 1,
            },
          }, busy ? translate('refreshing') : translate('refresh'))),

        notice === null ? null : noticeBar(
          notice.kind,
          notice.kind === 'ok' ? translate('saved') : `${translate('refreshFailed')}：${notice.message}`),

        h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap' } },
          h(Stat, { label: translate('providerRegistered'), value: registered ? data.provider : translate('unregistered') }),
          h(Stat, { label: translate('shimHealth'), value: healthy ? (shim.service ?? translate('healthy')) : translate('unhealthy') }),
          h(Stat, { label: translate('modelCount'), value: String(data.hostModelCount ?? models.length) }),
          h(Stat, { label: translate('shimPid'), value: shim.pid === null || shim.pid === undefined ? translate('none') : String(shim.pid) })),

        h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary, #888)' } },
          `${translate('baseUrl')}：${data.baseUrl ?? '—'}`),

        (missing.length > 0 || extra.length > 0)
          ? h('div', {
            style: {
              ...card, borderColor: 'var(--dsw-alias-label-warning, #d97706)',
              color: 'var(--dsw-alias-label-warning, #b45309)', fontSize: 12.5,
            },
          },
          translate('drift'),
          missing.length > 0 ? h('div', null, `${translate('driftMissing')}：${missing.join(', ')}`) : null,
          extra.length > 0 ? h('div', null, `${translate('driftExtra')}：${extra.join(', ')}`) : null)
          : null,

        h('div', { style: card },
          h('div', { style: { fontSize: 12.5, fontWeight: 600, marginBottom: 8 } }, translate('models')),
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 } },
            h('thead', null,
              h('tr', { style: { color: 'var(--dsw-alias-label-secondary, #888)', textAlign: 'left' } },
                h('th', { style: { padding: '4px 6px', fontWeight: 500 } }, translate('models')),
                h('th', { style: { padding: '4px 6px', fontWeight: 500 } }, translate('modelId')),
                h('th', { style: { padding: '4px 6px', fontWeight: 500 } }, translate('vision')),
                h('th', { style: { padding: '4px 6px', fontWeight: 500 } }, translate('reasoning')))),
            h('tbody', null, models.map((model) => h('tr', { key: model.id, style: { borderTop: '1px solid var(--dsw-alias-border-l1, #f0f0f0)' } },
              h('td', { style: { padding: '5px 6px' } }, model.name ?? model.id),
              h('td', { style: { padding: '5px 6px', color: 'var(--dsw-alias-label-secondary, #888)', fontFamily: 'ui-monospace, monospace' } }, model.id),
              h('td', { style: { padding: '5px 6px' } }, model.vision ? translate('yes') : translate('no')),
              h('td', { style: { padding: '5px 6px' } }, model.reasoning ? translate('yes') : translate('no'))))))),

        h('div', { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary, #999)', lineHeight: 1.6 } }, translate('tip')))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }))
        const t = ctx.locale.bind(NS)
        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: 'joycode', locale: NS, inject: () => ({ t }) },
          JoyCodePage))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: 'joycode', order: 26, label: () => t('title'), locale: NS },
          Icon))
        // 设置 → JoyCode：与 trae / CodeBuddy 同一个座位（settings.section，order 32 排在两者之后）。
        // inject 本身就是探测：宿主没声明这个槽位时什么都不注册，也不会报错。
        ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: SECTION_ID, order: 32, label: () => t('title'), locale: NS, inject: () => ({ t }) },
          JoyCodePage))
        try {
          ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
            { name: 'settings.section.icon', id: SECTION_ID, locale: NS },
            SettingsIcon))
        } catch (error) {
          console.error('[dsh-llm-joycode] settings nav icon failed to register (page unaffected):', error)
        }
      },
    }
  },
})
