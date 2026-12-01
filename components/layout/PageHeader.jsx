/**
 * PageHeader — consistent page title block (eyebrow + heading + subtitle).
 * `icon` (optional) is shown to the left of the title block, e.g. an agent avatar.
 */
export default function PageHeader({ eyebrow, title, subtitle, action, icon }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className={icon ? "flex items-center gap-4" : undefined}>
        {icon}
        <div>
          {eyebrow && (
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{eyebrow}</p>
          )}
          <h1 className="mt-1 text-2xl font-bold text-ink sm:text-3xl">{title}</h1>
          {subtitle && <p className="mt-1 max-w-2xl text-sm text-muted">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
