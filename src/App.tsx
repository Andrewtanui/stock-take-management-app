import { createContext, useContext, useState } from "react";
import {
  AlertOctagon,
  BarChart3,
  CalendarRange,
  ClipboardCheck,
  FileUp,
  FileInput,
  Gauge,
  GitCompareArrows,
  Grid3x3,
  LayoutDashboard,
  ListChecks,
  Menu,
  MessageSquareWarning,
  Network,
  PenLine,
  PieChart,
  Scale,
  Settings,
  ShoppingBasket,
  Shuffle,
  Target,
} from "lucide-react";
import { TODAY } from "./data/repository";
import { useStore } from "./data/store";
import { DATA_KIND } from "./data/source";
import { SLOGAN } from "./shared/brand";
import Overview from "./screens/Overview";
import StockTakes from "./screens/StockTakes";
import Allocate from "./screens/Allocate";
import Import from "./screens/Import";
import CountImport from "./screens/CountImport";
import Checks from "./screens/Checks";
import LiveBoard from "./screens/LiveBoard";
import Approvals from "./screens/Approvals";
import Variances from "./screens/Variances";
import Reconciliation from "./screens/Reconciliation";
import WeeklyPosition from "./screens/WeeklyPosition";
import Exceptions from "./screens/Exceptions";
import SignOff from "./screens/SignOff";
import Governance from "./screens/Governance";
import Mapping from "./screens/Mapping";
import DirectPurchases from "./screens/DirectPurchases";
import Issues from "./screens/Issues";
import Setup from "./screens/Setup";
import Reports from "./screens/Reports";
import Dashboards from "./screens/Dashboards";
import Locations from "./screens/Locations";
import { Logo } from "./ui/Logo";
import Assistant from "./ui/Assistant";
import { shortType } from "./data/scope";

export type Page =
  | "overview"
  | "stocktakes"
  | "allocate"
  | "import"
  | "countimport"
  | "checks"
  | "live"
  | "approvals"
  | "variances"
  | "recon"
  | "weekly"
  | "exceptions"
  | "signoff"
  | "governance"
  | "mapping"
  | "direct"
  | "issues"
  | "setup"
  | "reports"
  | "dashboards"
  | "locations";

const Nav = createContext<(p: Page) => void>(() => {});
export const useNav = () => useContext(Nav);

export default function App() {
  const store = useStore();
  const [page, setPage] = useState<Page>(store.setup ? "import" : "overview");
  const [menu, setMenu] = useState(false);
  const go = (p: Page) => {
    setPage(p);
    setMenu(false);
    window.scrollTo({ top: 0 });
  };

  const current = store.stockTake ?? store.stockTakes[0];
  const pendingSheets = store.sheets.filter((s) => s.status === "Submitted").length;
  const openVar = store.variances.filter((v) => v.state === "open").length;
  const overdue = store.exceptions.filter((e) => e.status !== "Closed" && e.dueDays < 0).length;
  const pendingMaps = store.changes.filter((c) => c.state === "Pending").length;
  const openIssues = store.issues.filter((i) => i.status === "Open").length;

  const groups: { label: string; items: { id: Page; label: string; icon: typeof Gauge; badge?: number }[] }[] = [
    { label: "", items: [{ id: "overview", label: "Overview", icon: LayoutDashboard }] },
    {
      label: "Stock take",
      items: [
        { id: "stocktakes", label: "Stock takes", icon: ClipboardCheck },
        { id: "allocate", label: "Allocate counters", icon: Shuffle },
        { id: "import", label: "XBS import", icon: FileUp },
        { id: "countimport", label: "Physical count import", icon: FileInput },
        { id: "checks", label: "Pre-count checks", icon: ListChecks },
        { id: "live", label: "Count day live", icon: Gauge },
        { id: "approvals", label: "Count approval", icon: ClipboardCheck, badge: pendingSheets },
      ],
    },
    {
      label: "Reconcile",
      items: [
        { id: "variances", label: "Variances", icon: GitCompareArrows, badge: openVar },
        { id: "recon", label: "Reconciliation", icon: Scale },
        { id: "weekly", label: "Weekly position", icon: CalendarRange },
        { id: "exceptions", label: "Exceptions", icon: AlertOctagon, badge: overdue },
        { id: "signoff", label: "Sign-off", icon: PenLine },
        { id: "governance", label: "Governance", icon: Target },
      ],
    },
    {
      label: "Reports",
      items: [
        { id: "dashboards", label: "Dashboards", icon: PieChart },
        { id: "reports", label: "Reports", icon: BarChart3 },
        { id: "locations", label: "Locations", icon: Grid3x3 },
      ],
    },
    {
      label: "Master data",
      items: [
        { id: "mapping", label: "Mapping", icon: Network, badge: pendingMaps },
        { id: "direct", label: "Direct purchases", icon: ShoppingBasket },
      ],
    },
    {
      label: "Support",
      items: [
        { id: "issues", label: "Problem reports", icon: MessageSquareWarning, badge: openIssues },
      ],
    },
    { label: "Admin", items: [{ id: "setup", label: "Set-up & audit", icon: Settings }] },
  ];

  const screens: Record<Page, JSX.Element> = {
    overview: <Overview />,
    stocktakes: <StockTakes />,
    allocate: <Allocate />,
    import: <Import />,
    countimport: <CountImport />,
    checks: <Checks />,
    live: <LiveBoard />,
    approvals: <Approvals />,
    variances: <Variances />,
    recon: <Reconciliation />,
    weekly: <WeeklyPosition />,
    exceptions: <Exceptions />,
    signoff: <SignOff />,
    governance: <Governance />,
    mapping: <Mapping />,
    direct: <DirectPurchases />,
    issues: <Issues />,
    setup: <Setup />,
    reports: <Reports />,
    dashboards: <Dashboards />,
    locations: <Locations />,
  };

  return (
    <Nav.Provider value={go}>
      <div className="shell">
        <header className="topbar">
          <button className="icon-btn menu-btn" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            <Menu size={22} aria-hidden />
          </button>
          <Logo sub="Stock Management" />
          <div className="role" title={store.roles.length ? `Signed in with ${store.roles.join(", ")}` : "You have no stock take role: you can view every screen but can't make changes. Ask IT to assign your role."}>
            <span className="avatar" aria-hidden>
              {store.me.split(" ").map((x) => x[0]).join("")}
            </span>
            <span className="role-who">
              <span className="role-name">{store.me}</span>
              <span className="role-roles">{store.roles.length ? store.roles.join(" · ") : "View only — no role"}</span>
            </span>
          </div>
          <div className="brand-bar topbar-bar" aria-hidden />
        </header>

        <aside className={"rail" + (menu ? " rail-open" : "")} aria-label="Main">
          <button className="rail-st" onClick={() => go(current ? "stocktakes" : "import")}>
            <span className="rail-st-label">{store.viewing ? "Looking at (read-only)" : "Current stock take"}</span>
            <span className="rail-st-name">
              {current ? `${shortType(current.type)} · ${current.countDate.replace(/^\w+ /, "")}` : "None yet"}
            </span>
            <span className="rail-st-row">
              <span>{current?.status ?? "Import XBS to start"}</span>
              <span className="rail-st-day">
                Day {TODAY.signOffDay}/{TODAY.signOffTarget}
              </span>
            </span>
            <span className="rail-st-track" aria-hidden>
              <span style={{ width: `${(TODAY.signOffDay / TODAY.signOffTarget) * 100}%` }} />
            </span>
          </button>
          {store.stockTakes.length > 1 && (
            <label className="rail-pick">
              <span>Show stock take</span>
              <select value={store.activeStockTake} onChange={(e) => store.viewStockTake(e.target.value)}>
                {store.stockTakes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {shortType(s.type)} · {s.countDate.replace(/^\w+ /, "")} · {s.id === store.currentStockTake ? "current" : s.status}
                  </option>
                ))}
              </select>
            </label>
          )}
          <nav>
            {groups.map((g) => (
              <div key={g.label} className="nav-group">
                {g.label && <div className="nav-label">{g.label}</div>}
                {g.items.map((it) => (
                  <button key={it.id} className="nav-item" aria-current={page === it.id ? "page" : undefined} onClick={() => go(it.id)}>
                    <it.icon size={18} strokeWidth={2} aria-hidden />
                    <span>{it.label}</span>
                    {!!it.badge && <span className="badge">{it.badge}</span>}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="rail-end">
            {DATA_KIND === "mock" && (
              <p className="rail-foot">
                Design preview — actions work in this tab but aren't saved. Expected stock is the real XBS snapshot of 2 Mar 2026; other
                figures are samples.
              </p>
            )}
            <p className="slogan">{SLOGAN}</p>
          </div>
        </aside>

        <main className="main">
          {store.viewing && (
            <div className="callout callout-info view-banner" role="status">
              <span>
                <strong>Looking at {store.stockTake?.title}</strong> ({store.stockTake?.status}). Every page shows this stock take; it's read-only, so
                nothing can be changed and Level 1 doesn't run.{" "}
                <button className="link" onClick={() => store.viewStockTake(undefined)}>
                  Back to the current stock take
                </button>
              </span>
            </div>
          )}
          {store.setup && (
            <div className="callout callout-warn setup-banner" role="status">
              <span>
                <strong>No stock take yet.</strong> Start as at month-end: 1.{" "}
                <button className="link" onClick={() => go("import")}>
                  Import the XBS reports
                </button>
                , 2.{" "}
                <button className="link" onClick={() => go("checks")}>
                  review the pre-count checks
                </button>
                , 3.{" "}
                <button className="link" onClick={() => go("stocktakes")}>
                  start the stock take
                </button>
                . Counting, approvals and reconciliation open once it has started.
              </span>
            </div>
          )}
          {screens[page]}
        </main>

        <Assistant />

        {store.toast && (
          <div className="toast" role="status">
            {store.toast}
          </div>
        )}
      </div>
    </Nav.Provider>
  );
}
