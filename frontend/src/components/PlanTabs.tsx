export type PlanTab = 'clarify' | 'plan'

export default function PlanTabs({
  active,
  onChange,
}: {
  active: PlanTab
  onChange: (tab: PlanTab) => void
}) {
  return (
    <div className="plan-tabs" role="tablist" aria-label="学习计划工作台">
      <button
        type="button"
        role="tab"
        aria-selected={active === 'clarify'}
        className={active === 'clarify' ? 'active' : ''}
        onClick={() => onChange('clarify')}
      >
        <span>01</span>
        <div>
          <b>目标澄清</b>
          <small>先把目标、基础和验收标准问清楚</small>
        </div>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={active === 'plan'}
        className={active === 'plan' ? 'active' : ''}
        onClick={() => onChange('plan')}
      >
        <span>02</span>
        <div>
          <b>路线与调整</b>
          <small>看路线、锁定任务、预览调整并只读查看调整记录</small>
        </div>
      </button>
    </div>
  )
}
