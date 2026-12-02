"use client";

import { useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/Display";
import { useI18n } from "@/components/ui/I18nProvider";
import { FilterChips, SearchField } from "@/components/ui/Filters";
import { interpolate } from "@/lib/i18n/dictionaries";
import { formatAmount } from "@/lib/format";
import type { CurrencyCode } from "@/lib/currency";
import { fold } from "@/lib/text";
import { DeleteResidenceModal, LeaveResidenceModal, ResidenceFormModal, type ResidenceDraft } from "./ResidenceModals";
import { ResidenceSettingsModal } from "./ResidenceSettingsModal";
import { ImportResidenceModal } from "./ImportResidenceModal";
import { useArchive } from "./useArchive";

export interface ResidenceCardView extends ResidenceDraft {
  /** URL key: `/residences/<slug>`. */
  slug: string;
  archived: boolean;
  lotCount: number;
  blocCount: number;
  cycleName: string | null;
  cycleIsOpen: boolean;
  collectionRate: number | null;
  /** Still to collect in the current cycle, in the residence's own currency. */
  outstandingMillimes: number | null;
  currency: CurrencyCode;
  role: string;
  /** Administrators can archive and restore a residence. */
  isAdmin: boolean;
  /** Its creator: the only one who can delete it; everyone else can leave it. */
  isOwner: boolean;
}

type ModalState =
  | { kind: "create" }
  | { kind: "import" }
  | { kind: "settings"; residence: ResidenceDraft }
  | { kind: "delete"; residence: ResidenceDraft }
  | { kind: "leave"; residence: ResidenceDraft }
  | null;

/**
 * "Mes résidences": a greeting and the figures across residences (with
 * "Import" beside "New residence"), a search and the active / archived
 * filter, then one card per residence — its collection on a ring, what is
 * still to collect, and its actions.
 */
export function HomeView({ residences, firstName }: { residences: ResidenceCardView[]; firstName: string }) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<"active" | "archived">("active");
  const [query, setQuery] = useState("");
  const [modal, setModal] = useState<ModalState>(null);
  const { setArchived, pending } = useArchive();

  const active = residences.filter((r) => !r.archived);
  const archived = residences.filter((r) => r.archived);
  const q = fold(query.trim());
  const visible = (filter === "active" ? active : archived).filter(
    (r) => !q || fold(r.name).includes(q) || fold(r.city).includes(q),
  );
  const close = () => setModal(null);
  // Residences the user created, then those they were invited to.
  const created = visible.filter((r) => r.isOwner);
  const shared = visible.filter((r) => !r.isOwner);
  const row = (r: ResidenceCardView) => (
    <div key={r.id} className={`res-row ${r.archived ? "opacity-80" : ""}`}>
      <span className="brand-mark res-row-mark res-a-mark" aria-hidden="true">
        {r.name.replace(/^Résidence\s+/i, "").charAt(0).toUpperCase() || "R"}
      </span>
      <div className="res-a-name flex min-w-0 flex-col">
        {r.archived ? (
          <span className="truncate text-[14.5px] font-semibold">{r.name}</span>
        ) : (
          <Link href={`/residences/${r.slug}`} className="res-row-name truncate text-[14.5px] font-semibold">
            {r.name}
          </Link>
        )}
        <span className="truncate text-[13px] text-muted">
          {[r.city, `${r.lotCount} ${t.lotsWord}`, r.isOwner ? t.roleCreator : (t as Record<string, string>)[`role${r.role}`]]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      <div className="res-a-cycle flex min-w-0 flex-col">
        <span className="text-xs text-muted">
          {r.archived ? t.statusArchived : r.cycleName ? (r.cycleIsOpen ? t.cycleOpenShort : t.lastCycleShort) : t.noCycle}
        </span>
        <span className="truncate text-[13.5px]">{r.cycleName ?? "—"}</span>
      </div>
      <div className="res-a-rate flex flex-col gap-1.5">
        <span className="flex items-baseline justify-between text-xs">
          <span className="text-muted">{t.dashCollection}</span>
          <b className="num font-semibold">{r.collectionRate === null ? "—" : `${r.collectionRate} %`}</b>
        </span>
        <div className="bar">
          <div className="bar-fill" style={{ width: `${r.collectionRate ?? 0}%` }} />
        </div>
      </div>
      <div className="res-a-out flex flex-col text-right">
        <span className="text-xs text-muted">{t.kpiOutstanding}</span>
        <b className="num font-semibold">{r.outstandingMillimes === null ? "—" : formatAmount(r.outstandingMillimes, r.currency)}</b>
      </div>
      <div className="res-a-actions flex items-center justify-end gap-1">
        <button
          type="button"
          className="icon-btn icon-btn-bare"
          aria-label={`${t.settings} — ${r.name}`}
          title={t.settings}
          onClick={() => setModal({ kind: "settings", residence: r })}
        >
          <Icon name="settings" size={16} />
        </button>
        {r.isAdmin && (
          <button
            type="button"
            className="icon-btn icon-btn-bare"
            aria-label={`${r.archived ? t.restore : t.archive} — ${r.name}`}
            title={r.archived ? t.restore : t.archive}
            disabled={pending}
            onClick={() => setArchived(r.id, !r.archived)}
          >
            <Icon name="archive" size={16} />
          </button>
        )}
        {r.isOwner ? (
          <button
            type="button"
            className="icon-btn icon-btn-bare icon-btn-danger"
            aria-label={`${t.delete} — ${r.name}`}
            title={t.delete}
            onClick={() => setModal({ kind: "delete", residence: r })}
          >
            <Icon name="trash" size={16} />
          </button>
        ) : (
          <button
            type="button"
            className="icon-btn icon-btn-bare icon-btn-danger"
            aria-label={`${t.leave} — ${r.name}`}
            title={t.leaveRowTitle}
            onClick={() => setModal({ kind: "leave", residence: r })}
          >
            <Icon name="logout" size={16} />
          </button>
        )}
        {!r.archived && (
          <Link href={`/residences/${r.slug}`} className="btn btn-ghost btn-sm ml-1.5">
            {t.open}
            <Icon name="chevronRight" size={14} />
          </Link>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="h-page">{interpolate(t.greeting, { name: firstName })}</h1>
          <p className="text-[13.5px] text-muted">{t.residencesIntro}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-ghost btn-icon-sm"
            aria-label={t.importResidence}
            title={t.importTitle}
            onClick={() => setModal({ kind: "import" })}
          >
            <Icon name="upload" />
            <span className="btn-label-sm-hide">{t.importResidence}</span>
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setModal({ kind: "create" })}>
            <Icon name="plus" strokeWidth={2.2} />
            {t.newResidence}
          </button>
        </div>
      </div>


      <div className="toolbar">
        <SearchField value={query} onChange={setQuery} placeholder={t.searchResidences} />
        <FilterChips
          label={t.yourResidences}
          value={filter}
          onChange={setFilter}
          options={[
            { key: "active", label: t.activeTab, count: active.length },
            { key: "archived", label: t.archivedTab, count: archived.length },
          ]}
        />
      </div>

      {visible.length === 0 && (filter === "archived" || q) ? (
        <EmptyState title={q ? undefined : t.emptyArchivedTitle} text={q ? t.noMatch : t.emptyArchivedText} />
      ) : (
        <>
          {(created.length > 0 || filter === "active") && (
            <SectionTitle title={t.createdResidences} count={created.length} />
          )}
          <section className="card overflow-hidden">
            {created.map((r) => row(r))}
            {filter === "active" && !q && (
              <button type="button" className="res-add" onClick={() => setModal({ kind: "create" })}>
                <span className="res-add-icon">
                  <Icon name="plus" size={16} />
                </span>
                <span className="flex flex-col text-left">
                  <span className="text-[14px] font-medium text-ink">{t.addResidenceCard}</span>
                  <span className="text-[13px] text-muted">{active.length ? t.addResidenceText : t.emptyActiveText}</span>
                </span>
              </button>
            )}
          </section>
          {shared.length > 0 && (
            <>
              <SectionTitle title={t.sharedResidences} count={shared.length} hint={t.sharedResidencesHint} />
              <section className="card overflow-hidden">{shared.map((r) => row(r))}</section>
            </>
          )}
        </>
      )}

      {modal?.kind === "create" && <ResidenceFormModal onClose={close} />}
      {modal?.kind === "import" && <ImportResidenceModal onClose={close} />}
      {modal?.kind === "settings" && (
        <ResidenceSettingsModal residenceId={modal.residence.id} residenceName={modal.residence.name} onClose={close} />
      )}
      {modal?.kind === "delete" && <DeleteResidenceModal residence={modal.residence} onClose={close} />}
      {modal?.kind === "leave" && <LeaveResidenceModal residence={modal.residence} onClose={close} />}
    </>
  );
}

/** A heading over one group of residence cards. */
function SectionTitle({ title, count, hint }: { title: string; count: number; hint?: string }) {
  return (
    <div className="-mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 className="h-card">{title}</h2>
      <span className="tab-count ml-0">{count}</span>
      {hint && <span className="text-[13px] text-muted">{hint}</span>}
    </div>
  );
}
