"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Icon } from "@/components/ui/Icon";
import { useI18n } from "@/components/ui/I18nProvider";
import { usePopover } from "@/components/ui/usePopover";
import type { CycleView } from "@/lib/cycle-view";
import { initials } from "@/lib/format";
import { useSection, useWorkspaceHref } from "./WorkspaceNav";
import { useResidenceBase } from "./ResidenceLink";
import { useSignOut } from "./useSignOut";

interface ResidenceItem {
  id: string;
  name: string;
  city: string;
  slug: string;
}

/**
 * The sidebar's own controls (the phone's top bar keeps ResidenceSwitcher,
 * CycleSwitcher and UserMenu): the residence on top, its cycle under it, the
 * account at the foot. Folded, each shows its icon alone; its name stays in
 * the title and aria-label. Their menus open beside the strip when folded.
 */
export function SideResidence({
  current,
  lotCount,
  residences,
}: {
  current: ResidenceItem;
  lotCount: number;
  residences: ResidenceItem[];
}) {
  const { t } = useI18n();
  const { open, toggle, close, ref } = usePopover();
  const subtitle = [current.city, `${lotCount} ${t.lotsWord}`].filter(Boolean).join(" · ");
  return (
    <div ref={ref} className="side-pop" data-open={open || undefined}>
      <button
        type="button"
        className="side-res"
        title={current.name}
        aria-label={`${t.switchResidence} — ${current.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <span className="brand-mark side-res-mark">R</span>
        <span className="side-hide flex min-w-0 flex-1 flex-col text-left leading-tight">
          <span className="truncate text-[13.5px] font-semibold text-ink">{current.name}</span>
          <span className="truncate text-xs text-muted">{subtitle}</span>
        </span>
        <span className="side-hide text-muted">
          <Icon name="chevronsUpDown" size={14} />
        </span>
      </button>
      {open && (
        <div role="menu" className="popover side-menu side-menu-down flex flex-col gap-0.5">
          <span className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-muted">{t.yourResidences}</span>
          {residences.map((r) => (
            <Link
              key={r.id}
              role="menuitem"
              href={`/residences/${r.slug}`}
              className="menu-item"
              aria-current={r.id === current.id}
              onClick={close}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[13.5px]">{r.name}</span>
                {r.city && <span className="text-xs text-muted">{r.city}</span>}
              </span>
              {r.id === current.id && (
                <span className="text-primary">
                  <Icon name="check" size={15} strokeWidth={2.4} />
                </span>
              )}
            </Link>
          ))}
          <div className="divider mx-1 my-1" />
          <Link href="/residences" role="menuitem" className="menu-item justify-start gap-2.5" onClick={close}>
            <Icon name="dashboard" size={15} />
            {t.allResidences}
          </Link>
        </div>
      )}
    </div>
  );
}

const DOT: Record<CycleView["status"], string> = {
  OPEN: "var(--badge-open-fg)",
  CLOSED: "var(--badge-closed-fg)",
  DRAFT: "var(--badge-draft-fg)",
};

export function SideCycle({ cycles, defaultCycleId }: { cycles: CycleView[]; defaultCycleId: string | null }) {
  const { t } = useI18n();
  const { open, toggle, close, ref } = usePopover();
  const pathname = usePathname();
  const base = useResidenceBase();
  const section = useSection();
  const href = useWorkspaceHref();
  const param = useSearchParams().get("cycle");
  const selected = cycles.find((c) => c.slug === param || c.id === param) ?? cycles.find((c) => c.id === defaultCycleId);

  if (!selected) {
    return (
      <Link href={`${base}/settings/cycles`} className="side-cycle" title={t.noCycle}>
        <Icon name="calendar" size={15} />
        <span className="side-hide flex-1 text-left">{t.noCycle}</span>
      </Link>
    );
  }
  // From settings, picking a cycle goes to its dashboard; elsewhere it stays on the same page.
  const targetPath = section.path === "/settings" ? "" : pathname.slice(base.length);
  const label = `${selected.name} · ${selected.statusLabel}`;
  return (
    <div ref={ref} className="side-pop" data-open={open || undefined}>
      <button
        type="button"
        className="side-cycle"
        title={label}
        aria-label={`${t.changeCycle} — ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: DOT[selected.status] }} />
        <span className="side-hide flex-1 truncate text-left">{label}</span>
        <span className="side-hide text-muted">
          <Icon name="chevronDown" size={14} />
        </span>
      </button>
      {open && (
        <div role="menu" className="popover side-menu side-menu-down flex flex-col gap-0.5">
          {cycles.map((c) => (
            <Link
              key={c.id}
              role="menuitem"
              href={href(targetPath, c.id === defaultCycleId ? null : c.slug)}
              className="menu-item"
              aria-current={c.id === selected.id}
              onClick={close}
            >
              <span className="flex min-w-0 flex-col">
                <span className="text-[13.5px]">{c.name}</span>
                <span className="text-xs text-muted">
                  {c.range} · {c.statusLabel}
                </span>
              </span>
              {c.id === selected.id && (
                <span className="text-primary">
                  <Icon name="check" size={15} strokeWidth={2.4} />
                </span>
              )}
            </Link>
          ))}
          <div className="divider mx-1 my-1" />
          <Link href={`${base}/settings/cycles`} role="menuitem" className="menu-item justify-start gap-2.5" onClick={close}>
            <Icon name="calendar" size={15} />
            {t.manageCycles}
          </Link>
        </div>
      )}
    </div>
  );
}

export function SideAccount({ user, role }: { user: { name: string; email: string }; role: string }) {
  const { t } = useI18n();
  const { run: signOut, pending } = useSignOut();
  const { open, toggle, close, ref } = usePopover();
  return (
    <div ref={ref} className="side-pop" data-open={open || undefined}>
      <button
        type="button"
        className="side-me"
        title={user.name}
        aria-label={t.accountMenu}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <span className="avatar avatar-sm">{initials(user.name)}</span>
        <span className="side-hide flex min-w-0 flex-1 flex-col text-left leading-tight">
          <span className="truncate text-[13px] font-medium text-ink">{user.name}</span>
          <span className="truncate text-xs text-muted">{role}</span>
        </span>
        <span className="side-hide text-muted">
          <Icon name="more" size={15} />
        </span>
      </button>
      {open && (
        <div role="menu" className="popover side-menu side-menu-up flex flex-col gap-0.5">
          <div className="flex flex-col px-2.5 pb-2 pt-1.5">
            <span className="text-[13px] font-semibold">{user.name}</span>
            <span className="truncate text-xs text-muted">{user.email}</span>
          </div>
          <div className="divider mx-1 mb-1" />
          <Link href="/account" role="menuitem" className="menu-item justify-start gap-2.5" onClick={close}>
            <Icon name="user" size={15} />
            {t.accountSettings}
          </Link>
          <div className="divider mx-1 my-1" />
          <button type="button" role="menuitem" className="menu-item justify-start gap-2.5" disabled={pending} onClick={signOut}>
            <Icon name="logout" size={15} />
            {t.signOut}
          </button>
        </div>
      )}
    </div>
  );
}
