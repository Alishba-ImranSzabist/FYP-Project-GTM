import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { LogOut, Menu, Settings, User, X } from "lucide-react";
import BrandMark from "../../../Shared_Components/BrandMark";
import { ROUTES } from "../../../constants/routes";

/**
 * App shell for every role panel: dark teal sidebar (brand, workspace, nav,
 * AI credits, account actions) + slim top bar (round avatar, profile & logout
 * icon buttons — no dropdown, no search/bell).
 */
export default function PanelShell({ config, user, onLogout, children }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(config.nav[0].items[0].label);
  const [logoutPending, setLogoutPending] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const { pathname } = useLocation();

  async function handleLogout() {
    if (logoutPending) return;
    setLogoutPending(true);
    setLogoutError("");
    try { await onLogout(); }
    catch (error) { setLogoutError(error.message || "Could not log out. Please try again."); }
    finally { setLogoutPending(false); }
  }

  // Nav items with a `to` (see panelConfig.js) are real pages and highlight by URL;
  // the others are still placeholders and highlight by click.
  const isCurrentPage = (to) => pathname === to || pathname.startsWith(`${to}/`);
  const itemContent = (it) => (
    <>
      <it.icon size={17} aria-hidden="true" />
      <span>{it.label}</span>
      {it.badge ? <em className="pnl-side__badge">{it.badge}</em> : null}
      {it.dot ? <em className="pnl-side__dot" /> : null}
    </>
  );

  const fullName = user?.fullName || "User";
  const initials = fullName
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const wsName = user?.companyName || "GTM workspace";
  const wsInitials = wsName
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="pnl">
      {open && <div className="pnl__overlay" onClick={() => setOpen(false)} />}

      <aside className={`pnl__side ${open ? "is-open" : ""}`}>
        <div className="pnl-side__top">
          <BrandMark tone="light" size="md" linked={false} />
          <div className="pnl-side__ws">
            <span className="pnl-side__ws-icon">{wsInitials}</span>
            <span className="pnl-side__ws-text">
              <strong>{wsName}</strong>
              <small>Workspace</small>
            </span>
          </div>
        </div>

        <nav className="pnl-side__nav" aria-label="Panel">
          {config.nav.map((sec) => (
            <div className="pnl-side__group" key={sec.section}>
              <span className="pnl-side__label">{sec.section}</span>
              <ul>
                {sec.items.map((it) => (
                  <li key={it.label}>
                    {it.to ? (
                      <Link
                        to={it.to}
                        className={`pnl-side__item ${isCurrentPage(it.to) ? "is-active" : ""}`}
                        onClick={() => setOpen(false)}
                      >
                        {itemContent(it)}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className={`pnl-side__item ${active === it.label ? "is-active" : ""}`}
                        onClick={() => {
                          setActive(it.label);
                          setOpen(false);
                        }}
                      >
                        {itemContent(it)}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="pnl-side__foot">
          <div className="pnl-credits">
            <div className="pnl-credits__row">
              <span>AI credits</span>
              <strong>742 / 1,000</strong>
            </div>
            <div className="pnl-credits__bar">
              <span style={{ width: "74.2%" }} />
            </div>
            <button
              type="button"
              className="pnl-credits__link"
              onClick={() => {
                setActive("Plan & Billing");
                setOpen(false);
              }}
            >
              View plan
            </button>
          </div>

          <Link to={ROUTES.profile} className="pnl-side__item" onClick={() => setOpen(false)}>
            <Settings size={17} aria-hidden="true" />
            <span>Account settings</span>
          </Link>
          <button type="button" className="pnl-side__item" onClick={handleLogout} disabled={logoutPending}>
            <LogOut size={17} aria-hidden="true" />
            <span>Log out</span>
          </button>
        </div>
      </aside>

      <div className="pnl__col">
        <header className="pnl__top">
          <button
            type="button"
            className="pnl__menu"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>

          <strong className="pnl__top-name">{fullName}</strong>

          <div className="pnl__top-right">
            <span className="pnl-user">
              <span className="pnl-user__avatar">
                {user?.avatar ? <img src={user.avatar} alt="" /> : initials}
              </span>
            </span>

            <Link
              to={ROUTES.profile}
              className="pnl-iconbtn pnl-iconbtn--teal"
              title="Profile"
              aria-label="Profile"
            >
              <User size={18} aria-hidden="true" />
            </Link>
            <button
              type="button"
              className="pnl-iconbtn pnl-iconbtn--danger"
              onClick={handleLogout}
              disabled={logoutPending}
              title="Log out"
              aria-label="Log out"
            >
              <LogOut size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        <main className="pnl__main">
          {logoutError && <div role="alert" className="form-alert" style={{ margin: "1rem" }}>{logoutError}</div>}
          {children}
        </main>
      </div>
    </div>
  );
}
