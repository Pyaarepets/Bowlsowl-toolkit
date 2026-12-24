import { useEffect } from 'react';
import { Icon, Wordmark } from './components/Icon';
import { go, useRoute } from './lib/route';
import { useData } from './lib/useData';
import Dashboard from './pages/Dashboard';
import Ingredients from './pages/Ingredients';
import IngredientDetail from './pages/IngredientDetail';
import Recipes from './pages/Recipes';
import RecipeEditor from './pages/RecipeEditor';
import RecipeDetail from './pages/RecipeDetail';
import Reports from './pages/Reports';
import SettingsPage from './pages/Settings';
import Counter from './pages/Counter';
import Sales from './pages/Sales';
import More from './pages/More';
import Finance from './pages/finance/Finance';
import Inventory from './pages/Inventory';
import { useAutoSalesSync } from './lib/useStock';
import { UpdateBanner } from './components/PwaPrompts';
import { OwnerLock } from './components/OnlineOrdering';
import { useAutoPublishMenu, useOwnerAccess } from './lib/ownerSync';
import { useCostingSync } from './lib/costingSync';
import { SyncBanner } from './components/SyncBanner';
import Queue from './pages/Queue';
import CustomerMode from './pages/CustomerMode';
import { useCustomerMode } from './lib/customerMode';
import { useQueue } from './lib/useQueue';
import { ShopPoster } from './components/ScanToOrder';
import { instagramUrl } from './shared/ordering';

const NAV = [
  ['counter', 'Counter', 'orders'],
  ['sales', 'Sales', 'reports'],
  ['dashboard', 'Costing', 'dashboard'],
  ['ingredients', 'Ingredients', 'ingredients'],
  ['recipes', 'Recipes', 'recipes'],
  ['more', 'More', 'more'],
] as const;

/** Pages reached from the More menu keep "More" highlighted. */
const UNDER_MORE = ['more', 'finance', 'settings', 'poster'];

export default function App() {
  const route = useRoute();
  const data = useData();
  const access = useOwnerAccess();
  useAutoPublishMenu(data, access.loggedIn);
  useCostingSync(data, access.loggedIn);
  useAutoSalesSync(data, access.loggedIn);
  // A counter phone opens on Counter. Pin that address, so it stays on Counter (mid-order too)
  // when synced recipes arrive later.
  const counterHome = (route[0] === 'home' || route[0] === '') && !access.locked && access.loggedIn && !data.loading && data.recipes.length === 0;
  useEffect(() => { if (counterHome) go('counter'); }, [counterHome]);
  const kiosk = useCustomerMode();
  // Open orders for the badge on Counter (the Queue page itself refreshes more often).
  const queue = useQueue(60000, access.loggedIn && !kiosk);

  // Customer Mode: only the self-order screen – nothing else is reachable without the owner PIN.
  if (kiosk) return <CustomerMode />;

  if (access.locked && access.server === 'checking') return <div className="empty">Loading…</div>;
  if (access.locked) return <OwnerLock />;

  // Opening screen: the counter phone (logged in, no recipes of its own) starts on Counter.
  let [section, id, action] = route;
  if (section === 'home' || section === '') section = counterHome ? 'counter' : 'dashboard';

  let page;
  if (data.loading) page = <div className="empty">Loading your kitchen…</div>;
  else if (section === 'counter') page = access.loggedIn ? <Counter key={id === 'for' ? action : ''} forPhone={id === 'for' && action && /^\d{10}$/.test(action) ? action : undefined} /> : <Sales data={data} server={access.server} />;
  else if (section === 'queue') page = access.loggedIn ? <Queue tab={id === 'online' || id === 'counter' ? id : 'all'} /> : <Sales data={data} server={access.server} />;
  else if (section === 'sales') page = <Sales data={data} server={access.server} />;
  else if (section === 'ingredients' && id) page = <IngredientDetail id={id} data={data} />;
  else if (section === 'ingredients') page = <Ingredients data={data} />;
  else if (section === 'recipes' && id === 'new') page = <RecipeEditor data={data} />;
  else if (section === 'recipes' && id && action === 'edit') page = <RecipeEditor id={id} data={data} />;
  else if (section === 'recipes' && id) page = <RecipeDetail id={id} data={data} />;
  else if (section === 'recipes') page = <Recipes data={data} />;
  else if (section === 'inventory') page = <Inventory data={data} />;
  else if (section === 'reports') page = <Reports data={data} />;
  else if (section === 'poster') page = <ShopPoster instagram={instagramUrl(data.settings.instagram) ?? undefined} />;
  else if (section === 'settings') page = <SettingsPage data={data} server={access.server} />;
  else if (section === 'more') page = <More />;
  else if (section === 'finance') page = <Finance tab={id} data={data} server={access.server} />;
  else page = <Dashboard data={data} />;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/" aria-label="Bowl Sowl – Home">
            <Wordmark />
          </a>
          <nav className="nav" aria-label="Main">
            {NAV.map(([key, label, icon]) => (
              <a key={key} href={'#/' + key} className={section === key || (key === 'dashboard' && section === 'reports') || (key === 'ingredients' && section === 'inventory') || (key === 'counter' && section === 'queue') || (key === 'more' && UNDER_MORE.includes(section)) ? 'active' : ''}>
                <Icon name={icon} size={20} />
                <span>{label}</span>
                {key === 'counter' && queue.open.length > 0 && <span className="nav-badge" aria-label={`${queue.open.length} orders in the queue`}>{queue.open.length}</span>}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main>
        {section !== 'counter' && <SyncBanner />}
        {page}
      </main>
      <UpdateBanner />
    </>
  );
}
