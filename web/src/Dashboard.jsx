import { useEffect, useState } from "react";
import { Menu, Plus } from "lucide-react";
import { useProfile } from "./hooks/useProfile";
import { useIsMobile } from "./hooks/useIsMobile";
import Sidebar from "./components/Sidebar";
import Board from "./components/board/Board";
import SpendView from "./components/SpendView";
import VendorsView from "./components/vendors/VendorsView";
import FindShopView from "./components/findshop/FindShopView";
import UnitsView from "./components/units/UnitsView";
import WorkOrdersView from "./components/workorders/WorkOrdersView";
import ReceiptInboxView from "./components/workorders/ReceiptInboxView";
import IntakeWizard from "./components/intake/IntakeWizard";
import OperationsView from "./components/OperationsView";
import SettingsView from "./components/settings/SettingsView";
import RosterView from "./components/roster/RosterView";
import HomeTimeView from "./components/roster/HomeTimeView";
import DriverSafetyView from "./components/driversafety/DriverSafetyView";
import AccountabilityView from "./components/accountability/AccountabilityView";
import CoachingView from "./components/coaching/CoachingView";
import DevicesView from "./components/devices/DevicesView";
import BrainView from "./components/brain/BrainView";
import { useBrainAccess } from "./hooks/useBrain";
import { useMyPages } from "./hooks/usePageAccess";
import PlanningRecommendations from "./components/planning/PlanningRecommendations";
import DispatchDriversView from "./components/dispatch/DispatchDriversView";
import DispatchPressureView from "./components/dispatch/DispatchPressureView";
import DispatchChainsView from "./components/dispatch/DispatchChainsView";
import DispatchCleanupView from "./components/dispatch/DispatchCleanupView";
import EmptyMileAuditView from "./components/payroll/EmptyMileAuditView";
import TrailerAuditView from "./components/dispatch/TrailerAuditView";
import NextMovesView from "./components/dispatch/NextMovesView";
import DispatchRulesView from "./components/dispatch/DispatchRulesView";
import TrackingView from "./components/tracking/TrackingView";
import ReloadsView from "./components/reloads/ReloadsView";
import MechanicView from "./components/mechanic/MechanicView";
import DriverHomeTimeView from "./components/driver/DriverHomeTimeView";
import InsuranceView from "./components/insurance/InsuranceView";
import InspectionsView from "./components/inspections/InspectionsView";
import RecruitingHomeView from "./components/recruiting/RecruitingHomeView";
import RecruitingView from "./components/recruiting/RecruitingView";
import OnboardingView from "./components/onboarding/OnboardingView";
import CampaignsView from "./components/recruiting/campaigns/CampaignsView";
import CampaignRecordView from "./components/recruiting/campaigns/CampaignRecordView";
import TasksView from "./components/recruiting/TasksView";
import AccountsView from "./components/recruiting/accounts/AccountsView";
import AccountRecordView from "./components/recruiting/accounts/AccountRecordView";
import ContactsView from "./components/recruiting/accounts/ContactsView";
import ContactRecordView from "./components/recruiting/accounts/ContactRecordView";
import CopilotWidget from "./components/copilot/CopilotWidget";
import "./ds/tokens.css";

// Group/page labels for the top bar's breadcrumb -- one global "New work
// order" CTA lives there instead (per the design_handoff shell spec), so no
// page header repeats it.
const PAGE_META = {
  board: { group: "Overview", page: "Board" },
  tracking: { group: "Overview", page: "Tracking" },
  reloads: { group: "Overview", page: "Reloads" },
  operations: { group: "Overview", page: "Operations" },
  workorders: { group: "Work", page: "Work orders" },
  receiptInbox: { group: "Work", page: "Receipt inbox" },
  intake: { group: "Work", page: "New work order" },
  spend: { group: "Fleet", page: "Spend" },
  units: { group: "Fleet", page: "Units" },
  vendors: { group: "Fleet", page: "Vendors" },
  findShop: { group: "Fleet", page: "Find a shop" },
  insurance: { group: "Fleet", page: "Insurance" },
  inspections: { group: "Fleet", page: "Inspections" },
  roster: { group: "Drivers", page: "Drivers" },
  hometime: { group: "Drivers", page: "Home time" },
  myHomeTime: { group: "Home time", page: "Request home time" },
  driverSafety: { group: "Drivers", page: "Safety Scorecard" },
  accountability: { group: "Drivers", page: "Accountability" },
  coaching: { group: "Drivers", page: "Coaching" },
  payrollAudit: { group: "Drivers", page: "Empty-mile audit" },
  brain: { group: "Company Brain", page: "Leadership view" },
  devices: { group: "Fleet", page: "Devices" },
  planningRecommendations: { group: "Planning", page: "Recommendations" },
  dispatchDrivers: { group: "Dispatch", page: "Drivers" },
  dispatchPressure: { group: "Dispatch", page: "Pressure" },
  dispatchChains: { group: "Dispatch", page: "Chains" },
  dispatchMoves: { group: "Dispatch", page: "Next moves" },
  dispatchTrailers: { group: "Dispatch", page: "Trailer audit" },
  dispatchCleanup: { group: "Dispatch", page: "Board cleanup" },
  dispatchRules: { group: "Dispatch", page: "Rules" },
  mechanic: { group: "Shop", page: "Mechanic queue" },
  recruitingHome: { group: "Recruiting", page: "Home" },
  recruitingLeads: { group: "Recruiting", page: "Leads" },
  onboarding: { group: "Recruiting", page: "Onboarding" },
  campaigns: { group: "Recruiting", page: "Campaigns" },
  campaignRecord: { group: "Recruiting", page: "Campaign" },
  accounts: { group: "Recruiting", page: "Accounts" },
  accountRecord: { group: "Recruiting", page: "Account" },
  contacts: { group: "Recruiting", page: "Contacts" },
  contactRecord: { group: "Recruiting", page: "Contact" },
  recruitingTasks: { group: "Recruiting", page: "Tasks" },
  settings: { group: "Admin", page: "Settings" },
};

// The only tabs a pure (non-admin) recruiter account can ever land on --
// Sidebar only ever shows them these, so any other stored/requested tab
// gets pinned back to the first one (see effectiveTab below).
const RECRUITER_TABS = ["recruitingHome", "recruitingLeads", "onboarding", "campaigns", "campaignRecord", "accounts", "accountRecord", "contacts", "contactRecord", "recruitingTasks"];

// A driver account (role === 'driver') only ever lands on its own
// self-service page -- same pinning approach as RECRUITER_TABS.
const DRIVER_TABS = ["myHomeTime"];

// Remembers the last tab across a browser refresh -- Dashboard has no
// router (per CLAUDE.md, plain useState tab switching), so a reload used
// to always remount back to "board" no matter what page you were on.
// Per-browser convenience only, not shared/critical state, so
// localStorage is fine; falls back to "board" for a first visit, a
// cleared/blocked store, or a stored tab that no longer exists.
const LAST_TAB_STORAGE_KEY = "clg_dashboard_last_tab";

function initialTab() {
  try {
    const stored = localStorage.getItem(LAST_TAB_STORAGE_KEY);
    // The two inspection pages were merged into one "Inspections" tab.
    if (stored === "annualCompliance" || stored === "midTripInspections") return "inspections";
    return stored && PAGE_META[stored] ? stored : "board";
  } catch {
    return "board";
  }
}

export default function Dashboard({ session }) {
  const [tab, setTab] = useState(initialTab);
  // Phone shell: the nav is a slide-over menu opened from the top bar's hamburger (see Sidebar).
  const isMobile = useIsMobile();
  const [menuOpen, setMenuOpen] = useState(false);
  // A vendor filter only carries over when coming from the Vendors page; the menu always opens Work orders unfiltered.
  const [woInitialVendorId, setWoInitialVendorId] = useState(null);
  const navigate = (id) => { setTab(id); setMenuOpen(false); setWoInitialVendorId(null); };
  const [woInitialCategory, setWoInitialCategory] = useState(null);
  const { profile, isAdmin, canUseMechanicQueue: roleMechanicQueue } = useProfile(session.user.id);
  const brainAccess = useBrainAccess(session.user.id);
  const pages = useMyPages(session.user.id);
  const canUseMechanicQueue = pages ? !!pages.mechanic : roleMechanicQueue;
  const staffPages = pages;
  const canUseBrain = !!brainAccess?.page;
  const isMechanic = profile?.role === "mechanic";
  const isRecruiter = profile?.role === "recruiter";
  const isDriver = profile?.role === "driver";
  // Dispatch screens are for planners: dispatcher / operations / admin (the data views enforce it too).
  const canUseDispatch = pages ? !!pages.dispatch : isAdmin || profile?.role === "dispatcher" || profile?.role === "maintenance" || profile?.role === "operations";
  // Coaching shows driver scores: same roles that may read the drivers table (admin / dispatcher / safety).
  const canUseCoaching = pages ? !!pages.coaching : isAdmin || profile?.role === "dispatcher" || profile?.role === "maintenance" || profile?.role === "safety";
  // A pure recruiter account (not also admin) only ever sees the
  // Recruiting nav group (Sidebar enforces that), so pin its content here
  // too regardless of what's in localStorage/state -- otherwise a stale
  // "board" tab from a previous session, or the sidebar logo's hard-coded
  // onNavigate("board"), would render fleet-maintenance content a
  // recruiter shouldn't have access to. Within the recruiting tabs
  // themselves, navigation works normally. A driver account gets the same
  // treatment, pinned to its own single page instead.
  const effectiveTab0 = isRecruiter && !isAdmin && !RECRUITER_TABS.includes(tab)
    ? "recruitingHome"
    : isDriver && !DRIVER_TABS.includes(tab)
      ? "myHomeTime"
      : tab;
  // An admin can switch a page off for one person (Settings -> Page access): show a notice instead of the page.
  const tabPageKey = effectiveTab0 === "planningRecommendations" ? "planning" : effectiveTab0.startsWith("dispatch") ? "dispatch"
    : RECRUITER_TABS.includes(effectiveTab0) ? "recruiting" : effectiveTab0;
  const pageBlocked = !!pages && !isDriver && !(isRecruiter && !isAdmin) && pages[tabPageKey] === false;
  const effectiveTab = pageBlocked ? "noAccess" : effectiveTab0;
  const [recruitingLeadsFilter, setRecruitingLeadsFilter] = useState(null);
  const [onboardingFilter, setOnboardingFilter] = useState(null);
  const [selectedCampaignId, setSelectedCampaignId] = useState(null);
  const [selectedAccountId, setSelectedAccountId] = useState(null);
  const [selectedContactId, setSelectedContactId] = useState(null);

  useEffect(() => {
    try { localStorage.setItem(LAST_TAB_STORAGE_KEY, tab); } catch { /* ignore */ }
  }, [tab]);

  const goToWorkOrders = (category, vendorId) => {
    setWoInitialCategory(category ?? null);
    setWoInitialVendorId(vendorId ?? null);
    setTab("workorders");
  };

  const goToRecruitingLeads = (filter) => {
    setRecruitingLeadsFilter(filter ?? null);
    setTab("recruitingLeads");
  };
  const goToOnboarding = (filter) => {
    setOnboardingFilter(filter ?? null);
    setTab("onboarding");
  };
  const goToCampaign = (campaignId) => {
    setSelectedCampaignId(campaignId);
    setTab("campaignRecord");
  };
  const goToAccount = (accountId) => {
    setSelectedAccountId(accountId);
    setTab("accountRecord");
  };
  const goToContact = (contactId) => {
    setSelectedContactId(contactId);
    setTab("contactRecord");
  };

  const { group, page } = PAGE_META[effectiveTab] ?? { group: "", page: "" };

  return (
    <div className="app" style={{ display: "flex", minHeight: "100vh", background: "var(--clg-surface-subtle)" }}>
      <Sidebar tab={effectiveTab} onNavigate={navigate} mobileOpen={menuOpen} onCloseMobile={() => setMenuOpen(false)} canUseMechanicQueue={canUseMechanicQueue} isAdmin={isAdmin} isMechanic={isMechanic} isRecruiter={isRecruiter} isDriver={isDriver} canUseDispatch={canUseDispatch} canUseCoaching={canUseCoaching} canUseBrain={canUseBrain} pageAccess={staffPages} email={session.user.email} displayName={profile?.full_name?.trim() || null} />

      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        <div style={{
          height: 64, flexShrink: 0, background: "#fff", boxShadow: "0 1px 0 rgba(34,59,98,.08)",
          position: "sticky", top: 0, zIndex: 1, display: "flex", alignItems: "center", padding: isMobile ? "0 8px" : "0 28px", gap: isMobile ? 4 : 0,
        }}>
          {isMobile && (
            <button
              onClick={() => setMenuOpen(true)} aria-label="Open menu"
              style={{ width: 44, height: 44, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "none", border: "none", cursor: "pointer", color: "var(--clg-navy)" }}
            >
              <Menu size={22} />
            </button>
          )}
          {!isMobile && (
            <span style={{ fontSize: 13, color: "var(--clg-pewter)" }}>
              {group}
              <span style={{ margin: "0 6px", color: "var(--clg-moon)" }}>/</span>
            </span>
          )}
          <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 600, fontSize: isMobile ? 15 : 14, color: "var(--clg-navy)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{page}</span>

          {effectiveTab !== "intake" && !isRecruiter && !isDriver && (
            <button
              onClick={() => setTab("intake")}
              aria-label="New work order"
              style={{
                marginLeft: "auto", display: "flex", alignItems: "center", justifyContent: "center", gap: 5, cursor: "pointer", flexShrink: 0,
                background: "var(--clg-scarlet)", border: "none",
                borderRadius: "var(--clg-radius-md)", padding: isMobile ? 0 : "9px 16px",
                width: isMobile ? 44 : undefined, height: isMobile ? 44 : undefined,
                fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 11.5,
                color: "#fff", textTransform: "uppercase", letterSpacing: "0.04em",
              }}
            >
              {isMobile ? <Plus size={20} /> : <><Plus size={13} /> New Work Order</>}
            </button>
          )}
        </div>

        <div style={{ flex: 1 }}>
          {effectiveTab === "noAccess" && <div style={{ padding: 40, textAlign: "center", color: "var(--clg-text-muted)" }}>You don't have access to this page. Ask an admin if you need it.</div>}
          {effectiveTab === "board" && <Board onGoToUnits={() => setTab("units")} />}
          {effectiveTab === "tracking" && <TrackingView />}
          {effectiveTab === "reloads" && <ReloadsView />}
          {effectiveTab === "workorders" && <WorkOrdersView key={woInitialVendorId || "all"} initialCategory={woInitialCategory} initialVendorId={woInitialVendorId} isAdmin={isAdmin} />}
          {effectiveTab === "receiptInbox" && !isMechanic && <ReceiptInboxView />}
          {effectiveTab === "intake" && <IntakeWizard onDone={() => setTab("board")} />}
          {effectiveTab === "spend" && (
            <SpendView
              onGoToWorkOrders={goToWorkOrders}
              onGoToUnits={() => setTab("units")}
              canViewAssetLifecycle={profile?.role !== "mechanic"}
            />
          )}
          {effectiveTab === "operations" && <OperationsView />}
          {effectiveTab === "units" && <UnitsView canViewAssetLifecycle={profile?.role !== "mechanic"} />}
          {effectiveTab === "findShop" && <FindShopView />}
          {effectiveTab === "vendors" && <VendorsView isAdmin={isAdmin} canApproveShops={profile?.role === "maintenance"} myName={profile?.full_name?.trim() || session.user.email} onGoToWorkOrders={(vendorId) => goToWorkOrders(null, vendorId)} />}
          {effectiveTab === "insurance" && !isMechanic && <InsuranceView onGoToUnits={() => setTab("units")} />}
          {effectiveTab === "inspections" && <InspectionsView onGoToWorkOrders={goToWorkOrders} onGoToUnits={() => setTab("units")} />}
          {effectiveTab === "roster" && <RosterView session={session} />}
          {effectiveTab === "hometime" && <HomeTimeView session={session} />}
          {effectiveTab === "driverSafety" && <DriverSafetyView />}
          {effectiveTab === "accountability" && <AccountabilityView session={session} />}
          {effectiveTab === "coaching" && canUseCoaching && <CoachingView isAdmin={isAdmin} />}
          {effectiveTab === "brain" && canUseBrain && <BrainView isOwner={!!brainAccess?.is_owner} panels={brainAccess?.panels} onNavigate={navigate} />}
          {effectiveTab === "devices" && <DevicesView canManage={isAdmin || ["dispatcher", "maintenance", "mechanic", "operations", "safety"].includes(profile?.role)} />}
          {effectiveTab === "planningRecommendations" && !isMechanic && <PlanningRecommendations />}
          {effectiveTab === "dispatchDrivers" && canUseDispatch && <DispatchDriversView />}
          {effectiveTab === "dispatchPressure" && canUseDispatch && <DispatchPressureView />}
          {effectiveTab === "dispatchChains" && canUseDispatch && <DispatchChainsView />}
          {effectiveTab === "payrollAudit" && pages?.payrollAudit && <EmptyMileAuditView />}
          {effectiveTab === "dispatchTrailers" && canUseDispatch && <TrailerAuditView />}
          {effectiveTab === "dispatchMoves" && canUseDispatch && <NextMovesView />}
          {effectiveTab === "dispatchCleanup" && canUseDispatch && <DispatchCleanupView />}
          {effectiveTab === "dispatchRules" && canUseDispatch && <DispatchRulesView isAdmin={isAdmin} />}
          {effectiveTab === "mechanic" && canUseMechanicQueue && <MechanicView />}
          {effectiveTab === "myHomeTime" && isDriver && <DriverHomeTimeView driverId={profile?.driver_id} />}
          {effectiveTab === "recruitingHome" && (isRecruiter || isAdmin) && (
            <RecruitingHomeView onGoToLeads={goToRecruitingLeads} onGoToOnboarding={goToOnboarding} />
          )}
          {effectiveTab === "recruitingLeads" && (isRecruiter || isAdmin) && (
            <RecruitingView
              initialFilter={recruitingLeadsFilter}
              onGoToCampaigns={() => setTab("campaigns")}
              onGoToCampaign={goToCampaign}
            />
          )}
          {effectiveTab === "onboarding" && (isRecruiter || isAdmin) && <OnboardingView initialFilter={onboardingFilter} />}
          {effectiveTab === "campaigns" && (isRecruiter || isAdmin) && (
            <CampaignsView onOpenCampaign={goToCampaign} onGoToLeads={() => setTab("recruitingLeads")} />
          )}
          {effectiveTab === "campaignRecord" && (isRecruiter || isAdmin) && (
            <CampaignRecordView
              campaignId={selectedCampaignId}
              onBack={() => setTab("campaigns")}
              onGoToLeads={() => setTab("recruitingLeads")}
            />
          )}
          {effectiveTab === "accounts" && (isRecruiter || isAdmin) && <AccountsView onOpenAccount={goToAccount} />}
          {effectiveTab === "accountRecord" && (isRecruiter || isAdmin) && (
            <AccountRecordView
              accountId={selectedAccountId}
              onBack={() => setTab("accounts")}
              onOpenCampaign={goToCampaign}
            />
          )}
          {effectiveTab === "contacts" && (isRecruiter || isAdmin) && <ContactsView onOpenContact={goToContact} />}
          {effectiveTab === "contactRecord" && (isRecruiter || isAdmin) && (
            <ContactRecordView
              contactId={selectedContactId}
              onBack={() => setTab("contacts")}
              onOpenAccount={goToAccount}
              onOpenCampaign={goToCampaign}
            />
          )}
          {effectiveTab === "recruitingTasks" && (isRecruiter || isAdmin) && <TasksView />}
          {effectiveTab === "settings" && isAdmin && <SettingsView />}
        </div>
      </div>

      <CopilotWidget />
    </div>
  );
}
