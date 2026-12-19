import { useState, useEffect, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  CirclePlay,
  LogIn,
  Menu,
  Plus,
  LayoutDashboard,
} from "lucide-react";
import { Brand, Modal } from "../components/Ui";
import {
  values,
  steps,
  features,
  advanced,
  benefits,
  industries,
  questions,
  type Point,
} from "./marketingContent";
import styles from "./Marketing.module.css";

const year = new Date().getFullYear();
const links = [
  ["home", "Home"],
  ["features", "Features"],
  ["how", "How It Works"],
  ["benefits", "Benefits"],
  ["industries", "Industries"],
  ["faq", "FAQ"],
];
const contact = import.meta.env.VITE_CONTACT_EMAIL?.trim();
const mail =
  contact && /^[^\s?&#@]+@[^\s?&#@]+\.[^\s?&#@]+$/.test(contact)
    ? "mailto:" + contact
    : undefined;

function Navigation({ employee }: { employee: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const [active, setActive] = useState("home");
  useEffect(() => {
    const targets = links
      .map(([id]) => document.getElementById(id)!)
      .sort((a, b) => a.offsetTop - b.offsetTop);
    function update() {
      setActive(
        targets
          .filter(
            (el) => el.getBoundingClientRect().top <= window.innerHeight * 0.33,
          )
          .at(-1)?.id ?? "home",
      );
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  const nav = (
    <nav aria-label="Main">
      {links.map(([id, label]) => (
        <a
          href={"#" + id}
          key={id}
          onClick={() => setMenu(false)}
          aria-current={active === id ? "location" : undefined}
        >
          {label}
        </a>
      ))}
    </nav>
  );
  return (
    <header className={styles.header}>
      <div className={styles.wrap}>
        <Brand />
        {nav}
        <div className={styles.access}>
          {mail && <a href={mail}>Contact Us</a>}
          {employee}
        </div>
        <button
          className="iconBtn"
          aria-label="Open navigation"
          aria-expanded={menu}
          onClick={() => setMenu(true)}
        >
          <Menu />
        </button>
      </div>
      {menu && (
        <Modal drawer label="Navigation" close={() => setMenu(false)}>
          {nav}
          {mail && <a href={mail}>Contact Us</a>}
          {employee}
        </Modal>
      )}
    </header>
  );
}
function Portraits() {
  return (
    <div
      className={styles.photos}
      role="img"
      aria-label="Three customers checking their phones"
    >
      <i />
      <i />
      <i />
      <svg
        viewBox="0 0 560 460"
        aria-hidden="true"
        fill="none"
        strokeWidth="3.5"
        strokeLinecap="round"
      >
        <g stroke="#f5b82e">
          {[0, 13, 26].map((y) => (
            <path
              key={y}
              transform={"translate(0 " + y + ")"}
              d="M10 42q10 -10 20 0t20 0t20 0t20 0"
            />
          ))}
        </g>
        <g stroke="#397fe8">
          <path d="M322 74l13 -21m1 34 24 -11m-57 -8 1 -21" />
        </g>
        <circle cx="508" cy="384" r="17" stroke="#f5b82e" />
        <g fill="#397fe8">
          {Array.from({ length: 20 }, (_, i) => (
            <circle
              key={i}
              cx={55 + (i % 5) * 16}
              cy={361 + Math.floor(i / 5) * 16}
              r="2.5"
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
function Heading({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.heading}>
      <span className={styles.kicker}>{label}</span>
      <h2>{children}</h2>
    </div>
  );
}
function Points({ items, variant }: { items: Point[]; variant: string }) {
  return (
    <div className={styles.points + " " + variant}>
      {items.map(([Icon, title, copy], index) => (
        <article key={title}>
          <span>
            <Icon size={30} strokeWidth={1.8} />
          </span>
          <div>
            {items === steps && <small>STEP 0{index + 1}</small>}
            <h3>{title}</h3>
            {copy && <p>{copy}</p>}
          </div>
        </article>
      ))}
    </div>
  );
}
const previews = [
  ["Administrator", "Manage services, staff and counter assignments."],
  [
    "Staff",
    "See the current ticket and waiting count, call the next customer and complete service.",
  ],
  [
    "Customer",
    "Check the counter, ticket number, people ahead and estimated wait.",
  ],
];
function Preview() {
  const [selected, select] = useState(0);
  const [name, caption] = previews[selected];
  const [idle, setIdle] = useState(false);
  const image = name === "Staff" && idle ? "idle" : name;
  return (
    <section id="preview" className={styles.preview}>
      <Heading label="Product preview">
        One platform. Three simple experiences.
      </Heading>
      <div role="tablist" aria-label="Product experience">
        {previews.map(([role], i) => (
          <button
            key={role}
            role="tab"
            id={"tab-" + i}
            aria-selected={i === selected}
            aria-controls="example"
            tabIndex={i === selected ? 0 : -1}
            onClick={() => select(i)}
            onKeyDown={(e) => {
              const next = (
                {
                  ArrowLeft: (i + 2) % 3,
                  ArrowRight: (i + 1) % 3,
                  Home: 0,
                  End: 2,
                } as Record<string, number>
              )[e.key];
              if (next !== undefined) {
                e.preventDefault();
                select(next);
                document.getElementById("tab-" + next)?.focus();
              }
            }}
          >
            {role}
          </button>
        ))}
      </div>
      <div
        id="example"
        role="tabpanel"
        aria-labelledby={"tab-" + selected}
        tabIndex={0}
      >
        <p>{caption}</p>
        {name === "Staff" && (
          <button className={styles.switchView} onClick={() => setIdle(!idle)}>
            {idle
              ? "Show service in progress"
              : "Show calling the next customer"}{" "}
            <ArrowRight size={16} />
          </button>
        )}
        <picture>
          <source
            media="(max-width:650px)"
            srcSet={"/" + image + "-mobile.webp"}
            width="390"
            height={name === "Administrator" ? 1246 : 844}
          />
          <img
            loading="lazy"
            width="1200"
            height="720"
            src={"/" + image + ".webp"}
            alt={
              name +
              " example with fictional data. " +
              (image === "idle"
                ? "The counter is ready to call the next customer."
                : caption)
            }
          />
        </picture>
      </div>
    </section>
  );
}
export default function Marketing({ dashboard }: { dashboard?: string }) {
  const employee = (
    <a className="btn" href={dashboard ?? "/login"}>
      {dashboard ? <LayoutDashboard size={18} /> : <LogIn size={18} />}
      {dashboard ? "Dashboard" : "Employee Login"}
    </a>
  );
  return (
    <div className={styles.site}>
      <Navigation employee={employee} />
      <main className={styles.wrap}>
        <section id="home" className={styles.hero}>
          <div>
            <span className={styles.kicker}>
              Smart Virtual Queue Management
            </span>
            <h1>
              Better Queues.
              <br />
              Better Customer
              <br />
              <em>
                Experiences
                <svg
                  viewBox="0 0 340 20"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path
                    d="M2 17Q117 -10 333 10Q341 12 334 16Q138 6 6 20Z"
                    fill="var(--gold)"
                  />
                </svg>
              </em>
              <b>.</b>
            </h1>
            <p>
              Transform the way your business manages waiting lines. Queue Flow
              helps customers join queues digitally, track their waiting time
              and receive service more conveniently, while your team manages
              every counter from one platform.
            </p>
            <div className={styles.actions}>
              <a className="btn" href="#features">
                Explore Features <ArrowRight size={19} />
              </a>
              <a className="btn outline" href="#how">
                <CirclePlay size={20} />
                See How It Works
              </a>
            </div>
          </div>
          <Portraits />
        </section>
        <Points items={values} variant={styles.values} />
        <section className={styles.why}>
          <img
            loading="lazy"
            src="/service-center.webp"
            width="1200"
            height="800"
            alt="A service adviser welcoming a customer at her counter"
          />
          <div>
            <Heading label="Why Queue Flow">
              A smarter way to manage customer waiting.
            </Heading>
            <p>
              When the lobby fills up, customers wonder how long they’ll wait.
              Staff have to decide where to help next. Queue Flow gives both
              sides a clearer view of the line.
            </p>
            <ul>
              {[
                "Move long lines off the lobby floor with digital tickets.",
                "Show customers their position and estimated wait.",
                "See where queues are growing and assign available staff.",
              ].map((t) => (
                <li key={t}>
                  <Check size={20} />
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section id="how">
          <Heading label="How it works">
            From QR code to service in four simple steps
          </Heading>
          <Points items={steps} variant={styles.steps} />
        </section>
        <aside>
          Give your customers the <strong>freedom to wait conveniently</strong>{" "}
          while your team stays in control of every queue.
        </aside>
        <section id="features">
          <Heading label="Features">
            Everything you need to manage a smarter queue
          </Heading>
          <Points items={features} variant={styles.cards} />
        </section>
        <section className={styles.blue}>
          <Heading label="Business features">
            Built for your everyday business operations
          </Heading>
          <Points items={advanced} variant={styles.advanced} />
        </section>
        <Preview />
        <section id="benefits">
          <Heading label="Benefits">Why businesses choose Queue Flow</Heading>
          <Points items={benefits} variant={styles.benefits} />
        </section>
        <section id="industries">
          <Heading label="Industries">
            Designed for businesses that serve people
          </Heading>
          <Points items={industries} variant={styles.industries} />
        </section>
        <section id="faq" className={styles.faq}>
          <Heading label="FAQ">Frequently asked questions</Heading>
          <div>
            {questions.map(([q, a]) => (
              <details key={q}>
                <summary>
                  {q}
                  <Plus size={20} />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>
        <section className={styles.cta}>
          <div>
            <h2>Ready to transform your customer experience?</h2>
            <p>
              Discover how Queue Flow can help your organization manage queues
              and deliver a more convenient service experience.
            </p>
          </div>
          <div>
            <a className="btn gold" href="#preview">
              Explore the Platform <ArrowRight size={18} />
            </a>
            {mail ? (
              <a className="btn gold" href={mail}>
                Contact Us
              </a>
            ) : (
              employee
            )}
          </div>
        </section>
      </main>
      <footer className={styles.wrap}>
        <div>
          <Brand />
          <p>
            Virtual queue management for organizations that serve people in
            person.
          </p>
        </div>
        <div>
          <strong>Product</strong>
          <a href="#features">Features</a>
          <a href="#how">How It Works</a>
          <a href="#benefits">Benefits</a>
        </div>
        <div>
          <strong>Discover</strong>
          <a href="#industries">Industries</a>
          <a href="#faq">FAQ</a>
          <a href="#preview">Product Preview</a>
        </div>
        <div>
          <strong>Access</strong>
          <a href={dashboard ?? "/login"}>
            {dashboard ? "Dashboard" : "Employee Login"}
          </a>
          {mail && <a href={mail}>{contact}</a>}
        </div>
        <small>© {year} Queue Flow. All rights reserved.</small>
      </footer>
    </div>
  );
}
