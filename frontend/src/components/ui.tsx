import { useEffect, useState, type ReactNode } from 'react'
import Icon from './Icon'

/* ---------------- toast ---------------- */
type ToastItem = { id: number; text: string }

export function toast(text: string) {
  window.dispatchEvent(new CustomEvent('app-toast', { detail: text }))
}

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([])
  useEffect(() => {
    const handler = (e: Event) => {
      const id = Date.now() + Math.random()
      setItems((prev) => [...prev, { id, text: (e as CustomEvent<string>).detail }])
      setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 2400)
    }
    window.addEventListener('app-toast', handler)
    return () => window.removeEventListener('app-toast', handler)
  }, [])
  return (
    <div className="toast-root">
      {items.map((t) => (
        <div className="toast" key={t.id}>
          {t.text}
        </div>
      ))}
    </div>
  )
}

/* ---------------- modal ---------------- */
interface ModalProps {
  title: string
  subtitle?: string
  wide?: boolean
  children: ReactNode
  footer?: ReactNode
  onClose: () => void
}

export function Modal({ title, subtitle, wide, children, footer, onClose }: ModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-mask" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`}>
        <div className="modal-head">
          <div style={{ flex: 1 }}>
            <h3>{title}</h3>
            {subtitle && <div className="s">{subtitle}</div>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <Icon name="close" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

/* ---------------- charts ---------------- */
export function Ring({ pct, size = 92, sw = 8, color = 'var(--primary)' }: { pct: number; size?: number; sw?: number; color?: string }) {
  const r = (size - sw) / 2
  const c = 2 * Math.PI * r
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#E7E1D5" strokeWidth={sw} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c - (c * pct) / 100}
        />
      </svg>
      <div className="val">
        <b>
          {pct}
          <small style={{ fontSize: 11 }}>%</small>
        </b>
        <span>完成度</span>
      </div>
    </div>
  )
}

export function Radar({ data }: { data: { k: string; v: number }[] }) {
  const size = 230
  const cx = size / 2
  const cy = size / 2
  const R = 78
  const n = data.length
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
  const pt = (i: number, r: number) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as const
  }
  const rings = [0.25, 0.5, 0.75, 1].map((k) => (
    <polygon
      key={k}
      points={data.map((_, i) => pt(i, R * k).join(',')).join(' ')}
      fill="none"
      stroke="#DDD6C7"
      strokeWidth={1}
    />
  ))
  const poly = data.map((d, i) => pt(i, (R * clamp(d.v, 5, 100)) / 100).join(',')).join(' ')

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <defs>
        <linearGradient id="radar-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1F5646" stopOpacity={0.28} />
          <stop offset="1" stopColor="#3E6F89" stopOpacity={0.16} />
        </linearGradient>
      </defs>
      {rings}
      {data.map((_, i) => (
        <line key={i} x1={cx} y1={cy} x2={pt(i, R)[0]} y2={pt(i, R)[1]} stroke="#DDD6C7" strokeWidth={1} />
      ))}
      <polygon points={poly} fill="url(#radar-fill)" stroke="#1F5646" strokeWidth={1.6} />
      {data.map((d, i) => {
        const [x, y] = pt(i, (R * clamp(d.v, 5, 100)) / 100)
        return <circle key={d.k} cx={x} cy={y} r={2.6} fill="#1F5646" />
      })}
      {data.map((d, i) => {
        const [x, y] = pt(i, R + 22)
        return (
          <text key={d.k} x={x} y={y} fill="#75776D" fontSize={10.5} textAnchor="middle" dominantBaseline="middle">
            {d.k}
          </text>
        )
      })}
    </svg>
  )
}

const DONUT_COLORS = ['#2A765C', '#B45F46', '#D6CEBD']

export function Donut({ items, size = 96 }: { items: { k: string; v: number }[]; size?: number }) {
  const total = items.reduce((a, b) => a + b.v, 0) || 1
  const r = size / 2 - 9
  const c = 2 * Math.PI * r
  let acc = 0
  return (
    <svg width={size} height={size}>
      {items.map((d, i) => {
        const len = (d.v / total) * c
        const el = (
          <circle
            key={d.k}
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={DONUT_COLORS[i % DONUT_COLORS.length]}
            strokeWidth={12}
            strokeDasharray={`${len} ${c - len}`}
            strokeDashoffset={-acc}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )
        acc += len
        return el
      })}
      <text x={size / 2} y={size / 2 - 2} textAnchor="middle" fontSize={17} fontWeight={700} fill="#1D2520">
        {items.reduce((a, b) => a + b.v, 0)}
      </text>
      <text x={size / 2} y={size / 2 + 14} textAnchor="middle" fontSize={9.5} fill="#83867B">
        任务总数
      </text>
    </svg>
  )
}

export const donutColor = (i: number) => DONUT_COLORS[i % DONUT_COLORS.length]

/* ---------------- misc ---------------- */
export function Loading({ text = '加载中…' }: { text?: string }) {
  return (
    <div className="loading">
      <div className="spinner" />
      {text}
    </div>
  )
}

export function Empty({ icon, title, desc, action }: { icon: string; title: string; desc: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} />
      <h3 style={{ marginTop: 10 }}>{title}</h3>
      <p>{desc}</p>
      {action}
    </div>
  )
}

export function Hint({ text, label = '?' }: { text: string; label?: string }) {
  return (
    <span className="hint-tip" tabIndex={0} aria-label={text}>
      <span className="hint-trigger" aria-hidden="true">{label}</span>
      <span className="hint-bubble" role="tooltip">{text}</span>
    </span>
  )
}

export function Skeleton({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  return (
    <div className={`skeleton-block ${className}`.trim()} aria-hidden="true">
      <div className="skeleton skeleton-title" />
      {Array.from({ length: lines }).map((_, index) => (
        <div className={`skeleton skeleton-line${index === lines - 1 ? ' short' : ''}`} key={index} />
      ))}
    </div>
  )
}

export const fmtDate = (iso?: string | null) => (iso ? iso.replace(/-/g, '.') : '—')

export const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const diffDays = (a: string, b: string) =>
  Math.round((new Date(`${b}T00:00:00`).getTime() - new Date(`${a}T00:00:00`).getTime()) / 86400000)
