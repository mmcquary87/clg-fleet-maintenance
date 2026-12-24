import { useEffect, useState } from "react";
import {
  LayoutGrid, MapPin, RefreshCw, BarChart3, ClipboardList, CircleDollarSign, Truck, Briefcase, User, Wrench,
  Settings, LogOut, ChevronsLeft, ChevronsRight, Shield, ShieldAlert, ClipboardCheck, UserPlus, FileCheck2, Home, Megaphone, ListChecks,
  Building2, Contact, Gavel, CalendarClock, Mail, Route, Users, Gauge, Eraser, SlidersHorizontal, Link2, X, Target, Cpu, Brain, ChevronDown, ChevronRight, Send, ArrowLeftRight, Calculator,
} from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { useIsMobile } from "../hooks/useIsMobile";

// Persistent left sidebar, per design_handoff/CLG-OS-Design-Package's shell
// spec (2026-09-04) -- replaces the old horizontal top-nav bar. 230px,
// navy, sticky full-height; five grouped sections; account chip pinned to
// the bottom. Collapsible to a 64px icon rail (2026-09-04, CLG) -- state
// persisted in localStorage so the choice survives a reload.
const NAV_GROUPS = [
  {
    id: "overview", label: "Overview",
    items: [
      { id: "board", label: "Board", Icon: LayoutGrid },
      { id: "tracking", label: "Tracking", Icon: MapPin },
      { id: "reloads", label: "Reloads", Icon: RefreshCw },
      { id: "operations", label: "Operations", Icon: BarChart3 },
    ],
  },
  {
    id: "work", label: "Work",
    items: [
      { id: "workorders", label: "Work orders", Icon: ClipboardList },
      { id: "receiptInbox", label: "Receipt inbox", Icon: Mail },
    ],
  },
  {
    id: "fleet", label: "Fleet",
    items: [
      { id: "spend", label: "Spend", Icon: CircleDollarSign },
      { id: "units", label: "Units", Icon: Truck },
      { id: "devices", label: "Devices", Icon: Cpu },
      { id: "vendors", label: "Vendors", Icon: Briefcase },
      { id: "findShop", label: "Find a shop", Icon: Wrench },
      { id: "insurance", label: "Insurance", Icon: Shield },
      { id: "inspections", label: "Inspections", Icon: ClipboardCheck },
    ],
  },
  // "Home time" was hidden pending a planned Power BI driver dashboard
  // (2026-09-04); re-enabled (2026-10-10) now that it has a dispatcher-
  // facing Requests tab (approve/deny driver-submitted home-time
  // requests) that needs a way in. "Driver Safety" is the first piece of
  // that planned dashboard, ported from the Power BI Driver Safety
  // Scorecard report (2026-10-07). "Accountability" ports
  // CLG_Driver_Accountability_Center.xlsx, the live progressive-discipline
  // tracker (2026-10-07).
  {
    id: "drivers", label: "Drivers",
    items: [
      { id: "roster", label: "Drivers", Icon: User },
      { id: "hometime", label: "Home time", Icon: CalendarClock },
      { id: "driverSafety", label: "Safety Scorecard", Icon: ShieldAlert },
      { id: "accountability", label: "Accountability", Icon: Gavel },
      { id: "coaching", label: "Coaching", Icon: Target },
      { id: "payrollAudit", label: "Empty-mile audit", Icon: Calculator },
    ],
  },
  // Recommendations from the externally-run freight-planning agent team
  // (2026-11-11) -- land here for a human to accept/dismiss, never acted
  // on directly. Not a mechanic's day-to-day view, same line CLG drew for
  // Insurance/Receipt Inbox -- filtered out below alongside those.
  {
    id: "planning", label: "Planning",
    items: [
      { id: "planningRecommendations", label: "Recommendations", Icon: Route },
    ],
  },
  // Dispatch planning module (spec: "CLG OS -- Dispatch Planning Module Spec", phase 1/2): read-only
  // decision-support screens for planners. Only shown to dispatchers / operations / admins
  // (canUseDispatch) -- the data views behind them return nothing for anyone else.
  {
    id: "dispatch", label: "Dispatch",
    items: [
      { id: "dispatchMoves", label: "Next moves", Icon: Send },
      { id: "dispatchTrailers", label: "Trailer audit", Icon: ArrowLeftRight },
      { id: "dispatchDrivers", label: "Drivers", Icon: Users },
      { id: "dispatchPressure", label: "Pressure", Icon: Gauge },
      { id: "dispatchChains", label: "Chains", Icon: Link2 },
      { id: "dispatchCleanup", label: "Board cleanup", Icon: Eraser },
      { id: "dispatchRules", label: "Rules", Icon: SlidersHorizontal },
    ],
  },
];

// A driver account's entire nav -- just its own self-service page, same
// "pure role gets one isolated group" treatment as RECRUITING_GROUP.
const DRIVER_GROUP = {
  id: "driverHome", label: "Home time",
  items: [{ id: "myHomeTime", label: "Request home time", Icon: CalendarClock }],
};

const RECRUITING_GROUP = {
  id: "recruiting", label: "Recruiting",
  items: [
    { id: "recruitingHome", label: "Home", Icon: Home },
    { id: "recruitingLeads", label: "Leads", Icon: UserPlus },
    { id: "onboarding", label: "Onboarding", Icon: FileCheck2 },
    { id: "campaigns", label: "Campaigns", Icon: Megaphone },
    { id: "accounts", label: "Accounts", Icon: Building2 },
    { id: "contacts", label: "Contacts", Icon: Contact },
    { id: "recruitingTasks", label: "Tasks", Icon: ListChecks },
  ],
};

const COLLAPSE_STORAGE_KEY = "clg-os-sidebar-collapsed";
const GROUPS_STORAGE_KEY = "clg-os-sidebar-open-groups";
const EXPANDED_WIDTH = 230;
const COLLAPSED_WIDTH = 64;

function initialsFor(text, isName) {
  if (isName) {
    const parts = (text || "").trim().split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }
  return (text || "").split("@")[0].slice(0, 2).toUpperCase();
}

function iconButtonStyle() {
  return {
    background: "none", border: "none", cursor: "pointer", color: "var(--clg-mercury)",
    display: "flex", padding: 4, flexShrink: 0,
  };
}

export default function Sidebar({ tab, onNavigate, canUseMechanicQueue, isAdmin, isMechanic, isRecruiter, isDriver, canUseDispatch, canUseCoaching, canUseBrain, pageAccess, email, displayName, mobileOpen = false, onCloseMobile }) {
  const [collapsedPreference, setCollapsedPreference] = useState(() => {
    try { return localStorage.getItem(COLLAPSE_STORAGE_KEY) === "1"; } catch { return false; }
  });
  // Foldable menu groups: the group holding the current page is always open; the rest follow the user's own
  // choice, remembered per browser. First visit: only Overview is open, so the whole menu fits without scrolling.
  const [openGroups, setOpenGroups] = useState(() => {
    try { const v = JSON.parse(localStorage.getItem(GROUPS_STORAGE_KEY) ?? "null"); if (Array.isArray(v)) return v; } catch { /* ignore */ }
    return ["overview"];
  });
  const toggleGroup = (id) => setOpenGroups((prev) => {
    const next = prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id];
    try { localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(next)); } catch { /* private mode etc */ }
    return next;
  });
  // Below the mobile breakpoint the sidebar is not a column at all: it is a labeled slide-over menu
  // (opened from the hamburger in the top bar) so the page gets the full phone width and every item
  // is readable -- the old 64px icon rail left ~20 unlabeled icons. Desktop keeps the user's own
  // persisted collapse preference untouched.
  const isMobile = useIsMobile();
  const collapsed = !isMobile && collapsedPreference;

  // Phone drawer: Escape closes it, and the page behind doesn't scroll while it is open.
  const drawerOpen = isMobile && mobileOpen;
  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onCloseMobile?.(); };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prevOverflow; };
  }, [drawerOpen, onCloseMobile]);

  const toggleCollapsed = () => {
    setCollapsedPreference((prev) => {
      const next = !prev;
      try { localStorage.setItem(COLLAPSE_STORAGE_KEY, next ? "1" : "0"); } catch { /* private mode etc -- fine to not persist */ }
      return next;
    });
  };

  // Insurance carries financial/valuation data, same "not the mechanic
  // role's day-to-day view" line CLG drew for Asset Lifecycle and driver
  // compliance -- filtered out of the group here rather than just hiding
  // the page content, so the nav link itself doesn't lead to a blank page.
  // The Receipt Inbox (billing/AP review) gets the same treatment.
  const dispatchGroups = canUseDispatch ? NAV_GROUPS : NAV_GROUPS.filter((g) => g.id !== "dispatch");
  // Coaching shows driver scores, so it is only for the roles allowed to see them (admin / dispatcher / safety).
  const navGroups = canUseCoaching
    ? dispatchGroups
    : dispatchGroups.map((g) => (g.id === "drivers" ? { ...g, items: g.items.filter((i) => i.id !== "coaching") } : g));
  const baseGroups = isMechanic
    ? navGroups.filter((g) => g.id !== "planning").map((g) => {
        if (g.id === "fleet") return { ...g, items: g.items.filter((i) => i.id !== "insurance") };
        if (g.id === "work") return { ...g, items: g.items.filter((i) => i.id !== "receiptInbox") };
        return g;
      })
    : navGroups;

  const withMechanic = canUseMechanicQueue
    ? [...baseGroups, { id: "mechanic", label: "Shop", items: [{ id: "mechanic", label: "Mechanic queue", Icon: Wrench }] }]
    : baseGroups;

  // A pure recruiter account gets ONLY the recruiting nav -- never falls
  // through to fleet-maintenance groups, which aren't their job (see
  // RECRUITING.md). A pure driver account gets the same isolation, its own
  // single-page group. An admin sees recruiting alongside everything else.
  // Company Brain: its own group, shown only to users with brain_access 'page' (v1: the owner). Enforced in the database too.
  const BRAIN_GROUP = { id: "brain", label: "Company Brain", items: [{ id: "brain", label: "Company Brain", Icon: Brain }] };
  const baseWithBrain = canUseBrain ? [...withMechanic, BRAIN_GROUP] : withMechanic;
  // Per-person page switches (Settings -> Page access): hide any item an admin has turned off for this user.
  const pageKeyOf = (groupId, itemId) => (groupId === "recruiting" ? "recruiting" : itemId === "planningRecommendations" ? "planning" : itemId.startsWith("dispatch") ? "dispatch" : itemId);
  // The Payroll audit page is opt-in: shown only when the access map says so (admin / finance by default).
  const applyPageAccess = (list) => list
    .map((g) => ({ ...g, items: g.items.filter((i) => (i.id === "payrollAudit" ? pageAccess?.payrollAudit === true : !pageAccess || g.id === "brain" || pageAccess[pageKeyOf(g.id, i.id)] !== false)) }))
    .filter((g) => g.items.length > 0);
  const groups = isDriver && !isAdmin
    ? [DRIVER_GROUP]
    : isRecruiter && !isAdmin
      ? [RECRUITING_GROUP]
      : applyPageAccess(isAdmin ? [...baseWithBrain, RECRUITING_GROUP] : baseWithBrain);

  const shellStyle = isMobile
    ? {
        position: "fixed", top: 0, left: 0, bottom: 0, width: "min(300px, 86vw)", zIndex: 60,
        background: "var(--clg-navy)", display: "flex", flexDirection: "column", padding: "20px 0",
        transform: mobileOpen ? "translateX(0)" : "translateX(-102%)",
        visibility: mobileOpen ? "visible" : "hidden",
        transition: mobileOpen ? "transform .2s ease" : "transform .2s ease, visibility 0s linear .2s",
        boxShadow: mobileOpen ? "0 0 32px rgba(0,0,0,.35)" : "none",
      }
    : {
        width: collapsed ? COLLAPSED_WIDTH : EXPANDED_WIDTH, flexShrink: 0, background: "var(--clg-navy)", minHeight: "100vh",
        position: "sticky", top: 0, alignSelf: "flex-start", display: "flex", flexDirection: "column", padding: "20px 0",
        transition: "width .15s ease",
      };

  return (
    <>
    {drawerOpen && (
      <div onClick={onCloseMobile} aria-hidden="true" style={{ position: "fixed", inset: 0, zIndex: 59, background: "rgba(18,33,61,.55)" }} />
    )}
    <div
      style={shellStyle}
      {...(isMobile ? { role: "dialog", "aria-modal": "true", "aria-label": "Main menu" } : {})}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: collapsed ? "center" : "space-between", padding: collapsed ? "0 0 22px" : "0 12px 22px 20px" }}>
        <button
          onClick={() => onNavigate("board")}
          style={{ display: "flex", alignItems: "center", gap: 10, background: "none", border: "none", cursor: "pointer", textAlign: "left", minWidth: 0 }}
        >
          <img src="/brand/mark-star-white.svg" alt="" style={{ width: 24, height: 24, flexShrink: 0 }} />
          {!collapsed && (
            <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.15, overflow: "hidden" }}>
              <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 14.5, letterSpacing: "0.05em", color: "#fff", textTransform: "uppercase", whiteSpace: "nowrap" }}>
                CLG OS
              </span>
              <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 600, fontSize: 9, letterSpacing: "0.14em", color: "var(--clg-mercury)", textTransform: "uppercase", whiteSpace: "nowrap" }}>
                Fleet &amp; Operations
              </span>
            </div>
          )}
        </button>
        {!collapsed && !isMobile && (
          <button onClick={toggleCollapsed} title="Collapse sidebar" style={iconButtonStyle()}>
            <ChevronsLeft size={15} />
          </button>
        )}
        {isMobile && (
          <button onClick={onCloseMobile} aria-label="Close menu" style={{ ...iconButtonStyle(), padding: 10, marginRight: -6 }}>
            <X size={20} />
          </button>
        )}
      </div>

      {collapsed && !isMobile && (
        <button
          onClick={toggleCollapsed} title="Expand sidebar"
          style={{ ...iconButtonStyle(), justifyContent: "center", width: "100%", marginBottom: 8 }}
        >
          <ChevronsRight size={15} />
        </button>
      )}

      <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: collapsed ? "0 8px" : "0 12px", display: "flex", flexDirection: "column", gap: collapsed ? 12 : 8 }}>
        {groups.map((group) => {
          const hasActive = group.items.some((i) => i.id === tab);
          const isOpen = collapsed || hasActive || openGroups.includes(group.id);
          return (
          <div key={group.id}>
            {collapsed ? (
              <div style={{ height: 1, background: "rgba(255,255,255,.1)", margin: "0 4px 12px" }} />
            ) : (
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                aria-expanded={isOpen}
                aria-label={`${group.label} menu`}
                style={{
                  display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", background: "none", border: "none", cursor: "pointer",
                  fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 10.5, letterSpacing: "0.15em",
                  color: "var(--clg-cool)", textTransform: "uppercase", padding: isMobile ? "10px 12px" : "4px 12px 6px", textAlign: "left",
                }}
              >
                {group.label}
                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
            )}
            {isOpen && group.items.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onNavigate(item.id)}
                  title={collapsed ? item.label : undefined}
                  style={{
                    display: "flex", alignItems: "center", justifyContent: collapsed ? "center" : "flex-start",
                    gap: collapsed ? 0 : 12, width: collapsed ? 40 : "calc(100% - 24px)", margin: collapsed ? "0 auto 4px" : "0 12px",
                    padding: collapsed ? "10px" : isMobile ? "14px 12px" : "10px 12px", borderRadius: "var(--clg-radius-md)", border: "none", cursor: "pointer", textAlign: "left",
                    background: active ? "var(--clg-royal)" : "transparent",
                    color: active ? "#fff" : "var(--clg-mercury)",
                    fontFamily: "var(--clg-font-body)", fontWeight: active ? 600 : 500, fontSize: isMobile ? 15 : 13.5,
                  }}
                >
                  <item.Icon size={16} style={{ flexShrink: 0 }} />
                  {!collapsed && item.label}
                </button>
              );
            })}
          </div>
          );
        })}
      </div>

      <div style={{ padding: collapsed ? "14px 8px 0" : "14px 20px 0", marginTop: 12, borderTop: "1px solid rgba(255,255,255,.1)" }}>
        <div style={{ display: "flex", flexDirection: collapsed ? "column" : "row", alignItems: "center", gap: 10 }}>
          <div style={{
            width: 28, height: 28, borderRadius: "var(--clg-radius-sm)", background: "var(--clg-reflection)",
            display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
            fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 11, color: "var(--clg-navy)",
          }}
          title={collapsed ? (displayName || email) : undefined}
          >
            {initialsFor(displayName || email, !!displayName)}
          </div>
          {!collapsed && (
            <div style={{ flex: 1, overflow: "hidden" }}>
              <div style={{ fontSize: 11.5, color: "var(--clg-moon)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {displayName || email}
              </div>
            </div>
          )}
          {isAdmin && (
            <button onClick={() => onNavigate("settings")} title="Settings" style={isMobile ? { ...iconButtonStyle(), padding: 12 } : iconButtonStyle()}>
              <Settings size={14} />
            </button>
          )}
          <button onClick={() => supabase.auth.signOut()} title="Sign out" style={isMobile ? { ...iconButtonStyle(), padding: 12 } : iconButtonStyle()}>
            <LogOut size={14} />
          </button>
        </div>
      </div>
    </div>
    </>
  );
}
